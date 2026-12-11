import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { charLen, type AgentProfile, type Post } from '@xpaper/shared'
import { ArrowLeft, AtSign, CornerDownRight, Loader2, Send } from 'lucide-react'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { useStreamStore } from '../lib/streamStore'
import { useUiStore } from '../lib/uiStore'
import { syncJobStream } from '../lib/ws'
import { PostCard } from '../components/post/PostCard'

type ThreadCache = { root: Post; siblings: Post[]; replies: Post[] }

interface ReplyNode {
  post: Post
  children: ReplyNode[]
}

function buildReplyTree(rootId: number, replies: Post[]): ReplyNode[] {
  const byParent = new Map<number, Post[]>()
  for (const r of replies) {
    const parentId = r.parent_id ?? rootId
    const bucket = byParent.get(parentId) ?? []
    bucket.push(r)
    byParent.set(parentId, bucket)
  }

  const build = (parentId: number): ReplyNode[] => {
    const items = byParent.get(parentId) ?? []
    return items.map(post => ({ post, children: build(post.id) }))
  }

  // Include root children plus any orphans whose parent was deleted
  const visited = new Set<number>()
  const collectIds = (nodes: ReplyNode[]) => {
    for (const n of nodes) {
      visited.add(n.post.id)
      collectIds(n.children)
    }
  }
  const tree = build(rootId)
  collectIds(tree)
  for (const r of replies) {
    if (!visited.has(r.id)) {
      tree.push({ post: r, children: build(r.id) })
      visited.add(r.id)
    }
  }
  return tree
}

export function ThreadPage() {
  const { id } = useParams<{ id: string }>()
  const postId = Number(id)
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)

  const [replyText, setReplyText] = useState('')
  const [replyTargetId, setReplyTargetId] = useState<number | null>(null)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const { data: thread, isLoading, isError } = useQuery({
    queryKey: queryKeys.thread(postId),
    queryFn: async () => (await api.request('thread', { params: { id: String(postId) } })).data,
    enabled: Number.isFinite(postId),
  })

  const rootId = thread?.root.id ?? postId

  const { data: paper } = useQuery({
    queryKey: queryKeys.paper(thread?.root.paper_id ?? 0),
    queryFn: async () =>
      (await api.request('getPaper', { params: { id: String(thread!.root.paper_id) } })).data,
    enabled: Boolean(thread?.root.paper_id),
  })

  const { data: agents = [] } = useQuery({
    queryKey: queryKeys.agents(),
    queryFn: async () => (await api.request('agents')).data.items,
  })

  const { data: paperJobs } = useQuery({
    queryKey: queryKeys.jobs({ paper_id: thread ? String(thread.root.paper_id) : undefined, limit: '50' }),
    queryFn: async () =>
      (
        await api.request('jobs', {
          query: { paper_id: String(thread!.root.paper_id), limit: '50' },
        })
      ).data.items,
    enabled: Boolean(thread?.root.paper_id),
  })

  const availableJobIds = useMemo(() => new Set((paperJobs ?? []).map(j => j.id)), [paperJobs])
  const agentsById = useMemo(() => new Map<number, AgentProfile>(agents.map(a => [a.id, a])), [agents])

  // Focus composer if navigated via R key
  useEffect(() => {
    const state = location.state as { focusComposer?: boolean } | null
    if (state?.focusComposer) {
      setTimeout(() => textareaRef.current?.focus(), 60)
    }
  }, [location.state])

  // Re-sync any active streaming/pending agent replies on thread load
  useEffect(() => {
    if (!thread) return
    const streamState = useStreamStore.getState().streams
    for (const r of thread.replies) {
      if (
        r.author_type === 'agent' &&
        (r.status === 'pending' || r.status === 'streaming') &&
        r.meta.job_id !== null
      ) {
        const existing = streamState[r.id]
        if (!existing || existing.jobId !== r.meta.job_id) {
          void syncJobStream(r.meta.job_id, r.id, r.revision, queryClient)
        }
      }
    }
  }, [thread, queryClient])

  const enabledAgents = useMemo(() => paper?.ai_policy === 'blocked' ? [] : agents.filter(a => a.enabled), [agents, paper?.ai_policy])
  const filteredMentions = useMemo(() => {
    if (mentionQuery === null) return []
    const q = mentionQuery.toLowerCase()
    return enabledAgents.filter(
      a => a.handle.toLowerCase().includes(q) || a.display_name.toLowerCase().includes(q),
    )
  }, [enabledAgents, mentionQuery])

  const handleTextChange = (value: string) => {
    setReplyText(value)
    const caret = textareaRef.current?.selectionStart ?? value.length
    const before = value.slice(0, caret)
    const match = before.match(/(?:^|\s)@([a-zA-Z0-9_]*)$/)
    if (match) {
      setMentionQuery(match[1])
      setMentionIndex(0)
    } else {
      setMentionQuery(null)
    }
  }

  const insertMention = (handle: string) => {
    const el = textareaRef.current
    const caret = el?.selectionStart ?? replyText.length
    const before = replyText.slice(0, caret)
    const after = replyText.slice(caret)
    const replaced = before.replace(/(^|\s)@[a-zA-Z0-9_]*$/, `$1@${handle} `)
    setReplyText(replaced + after)
    setMentionQuery(null)
    requestAnimationFrame(() => {
      if (el) {
        el.focus()
        el.setSelectionRange(replaced.length, replaced.length)
      }
    })
  }

  const submitReply = useMutation({
    mutationFn: async ({ targetId, text }: { targetId: number; text: string }) => {
      const request_id = crypto.randomUUID()
      const { data } = await api.request('reply', {
        params: { id: String(targetId) },
        body: { text, request_id },
      })
      return data
    },
    onSuccess: data => {
      setReplyText('')
      setReplyTargetId(null)
      setMentionQuery(null)

      // Upsert created post + placeholders by ID (safe if WS post.created arrived first)
      const upsert = (old: ThreadCache | undefined): ThreadCache | undefined => {
        if (!old) return old
        const map = new Map<number, Post>(old.replies.map(r => [r.id, r]))
        map.set(data.post.id, data.post)
        for (const placeholder of data.placeholders) {
          if (!map.has(placeholder.id)) map.set(placeholder.id, placeholder)
        }
        const replies = Array.from(map.values()).sort(
          (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
        )
        return { ...old, replies }
      }
      queryClient.setQueryData<ThreadCache>(queryKeys.thread(postId), upsert)
      if (rootId !== postId) {
        queryClient.setQueryData<ThreadCache>(queryKeys.thread(rootId), upsert)
      }
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
    },
    onError: err => {
      pushToast(formatApiError(err, '답글을 등록하지 못했습니다.'), 'error')
    },
  })

  const deletePostMutation = useMutation({
    mutationFn: async (target: Post) => {
      await api.request('deletePost', { params: { id: String(target.id) } })
      return target
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.thread(postId) })
      if (rootId !== postId) void queryClient.invalidateQueries({ queryKey: queryKeys.thread(rootId) })
      pushToast('답글을 삭제했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const cancelJobMutation = useMutation({
    mutationFn: async (jobId: number) =>
      (await api.request('cancelJob', { params: { id: String(jobId) } })).data,
    onSuccess: job => {
      useStreamStore.getState().markTerminal(job.reply_post_id, job.id)
      void queryClient.invalidateQueries({ queryKey: queryKeys.thread(postId) })
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      pushToast('에이전트 응답 생성을 취소했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const retryJobMutation = useMutation({
    mutationFn: async (jobId: number) =>
      (
        await api.request('retryJob', {
          params: { id: String(jobId) },
          body: { request_id: crypto.randomUUID() },
        })
      ).data,
    onSuccess: newJob => {
      useStreamStore.getState().clearStream(newJob.reply_post_id)
      void queryClient.invalidateQueries({ queryKey: queryKeys.thread(postId) })
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      pushToast('에이전트에게 다시 요청했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const replyTree = useMemo(
    () => (thread ? buildReplyTree(thread.root.id, thread.replies) : []),
    [thread],
  )

  const effectiveTargetId = replyTargetId ?? thread?.root.id ?? postId
  const targetPost = useMemo(() => {
    if (!thread || !replyTargetId) return null
    return thread.replies.find(r => r.id === replyTargetId) ?? null
  }, [thread, replyTargetId])

  const textLength = charLen(replyText)
  const canSubmit = replyText.trim().length > 0 && textLength <= 2000 && !submitReply.isPending

  const handleJumpToSeq = (seq: number) => {
    const targetPaperId = thread?.root.paper_id ?? paper?.id
    if (targetPaperId) {
      navigate(`/papers/${targetPaperId}?seq=${seq}`)
    }
  }

  const renderReplyNodes = (nodes: ReplyNode[], depth = 0) =>
    nodes.map(node => (
      <div
        key={node.post.id}
        style={{ paddingLeft: depth > 0 ? `${Math.min(depth, 3) * 18}px` : undefined }}
        className={depth > 0 ? 'border-l-2 border-zinc-200/80 dark:border-zinc-800/80' : ''}
      >
        <PostCard
          post={node.post}
          paper={paper}
          agentsById={agentsById}
          highlighted={node.post.id === postId && postId !== thread?.root.id}
          onJumpToSeq={handleJumpToSeq}
          onReplyClick={p => {
            setReplyTargetId(p.id)
            if (p.author_type === 'agent' && p.agent?.handle === 'advisor' && enabledAgents.some(agent => agent.handle === 'advisor')) {
              setReplyText(value => value.trim() ? value : '@advisor ')
            }
            textareaRef.current?.focus()
          }}
          onDeletePost={p => {
            if (window.confirm('이 답글(하위 답글 포함)을 삭제할까요?')) {
              deletePostMutation.mutate(p)
            }
          }}
          onCancelJob={jobId => cancelJobMutation.mutate(jobId)}
          onRetryJob={jobId => retryJobMutation.mutate(jobId)}
          canRetryJob={node.post.meta.job_id !== null && availableJobIds.has(node.post.meta.job_id)}
        />
        {node.children.length > 0 && renderReplyNodes(node.children, depth + 1)}
      </div>
    ))

  return (
    <div>
      {/* Sticky header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/80 bg-white/90 px-3 py-2.5 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="뒤로"
            className="rounded-full p-2 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-[15px] font-extrabold">스레드</h1>
            {paper && (
              <Link
                to={`/papers/${paper.id}${thread?.root.seq ? `?seq=${thread.root.seq}` : ''}`}
                className="block truncate text-xs text-sky-600 hover:underline dark:text-sky-400"
              >
                {paper.title}
              </Link>
            )}
          </div>
        </div>
      </header>

      {isLoading ? (
        <div className="flex justify-center py-16 text-zinc-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : isError || !thread ? (
        <div className="p-8 text-center text-sm text-zinc-500">
          스레드를 불러올 수 없습니다.
        </div>
      ) : (
        <div>
          {/* Same-paragraph siblings + focal root post */}
          {thread.siblings.map((sib, idx, arr) => {
            const isRoot = sib.id === thread.root.id
            return (
              <PostCard
                key={sib.id}
                post={sib}
                paper={paper}
                focal={isRoot}
                showThreadLineUp={idx > 0}
                showThreadLineDown={idx < arr.length - 1}
                onJumpToSeq={handleJumpToSeq}
                onOpenThread={!isRoot ? p => navigate(`/posts/${p.id}`) : undefined}
                onReplyClick={() => {
                  setReplyTargetId(null)
                  textareaRef.current?.focus()
                }}
              />
            )
          })}

          {/* Composer */}
          <section className="relative border-b border-zinc-200/80 bg-zinc-50/50 p-4 dark:border-zinc-800/80 dark:bg-zinc-950/50">
            {targetPost && (
              <div className="mb-2 flex items-center justify-between rounded-lg bg-sky-500/10 px-2.5 py-1 text-xs text-sky-700 dark:text-sky-300">
                <span className="flex items-center gap-1 truncate">
                  <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                  {targetPost.author_type === 'agent'
                    ? `@${targetPost.agent?.handle ?? '삭제된 에이전트'}`
                    : '내 메모'}
                  에게 답글 작성 중
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTargetId(null)}
                  className="ml-2 font-semibold hover:underline"
                >
                  원문으로 변경
                </button>
              </div>
            )}

            <div className="relative">
              <textarea
                ref={textareaRef}
                rows={3}
                value={replyText}
                onChange={e => handleTextChange(e.target.value)}
                onKeyDown={e => {
                  if (mentionQuery !== null && filteredMentions.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setMentionIndex(i => (i + 1) % filteredMentions.length)
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setMentionIndex(i => (i - 1 + filteredMentions.length) % filteredMentions.length)
                      return
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault()
                      insertMention(filteredMentions[mentionIndex].handle)
                      return
                    }
                    if (e.key === 'Escape') {
                      setMentionQuery(null)
                      return
                    }
                  }
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
                    e.preventDefault()
                    submitReply.mutate({ targetId: effectiveTargetId, text: replyText.trim() })
                  }
                }}
                placeholder="메모를 남기거나 @summarizer 처럼 에이전트를 멘션해 질문해 보세요…"
                className="w-full resize-none rounded-2xl border border-zinc-200 bg-white p-3 text-sm outline-none transition-colors focus:border-sky-500 dark:border-zinc-800 dark:bg-black"
              />

              {/* @Mention autocomplete dropdown */}
              {mentionQuery !== null && filteredMentions.length > 0 && (
                <div className="absolute right-0 left-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
                  {filteredMentions.map((agent, idx) => (
                    <button
                      key={agent.id}
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault()
                        insertMention(agent.handle)
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm ${
                        idx === mentionIndex
                          ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'hover:bg-zinc-100 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-100 text-sm dark:bg-violet-950">
                        {agent.avatar || agent.display_name.slice(0, 1)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{agent.display_name}</p>
                        <p className="truncate font-mono text-xs text-zinc-500">
                          @{agent.handle} ·{' '}
                          {agent.adapter === 'pi'
                            ? `${agent.config.provider}/${agent.config.model}`
                            : '연습용(모의)'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {paper?.ai_policy === 'blocked' && <p className="mt-2 text-xs text-zinc-500">이 논문은 AI 요청이 차단되어 있습니다. 일반 메모를 남길 수 있습니다.</p>}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {enabledAgents.slice(0, 4).map(agent => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => {
                      const prefix = replyText.trim() ? `${replyText} ` : ''
                      setReplyText(`${prefix}@${agent.handle} `)
                      textareaRef.current?.focus()
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-600 hover:border-sky-400 hover:text-sky-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    <AtSign className="h-3 w-3" />
                    {agent.handle}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3">
                <span
                  className={`font-mono text-xs ${
                    textLength > 2000 ? 'font-bold text-rose-500' : 'text-zinc-400'
                  }`}
                >
                  {textLength}/2000
                </span>
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={() =>
                    submitReply.mutate({ targetId: effectiveTargetId, text: replyText.trim() })
                  }
                  className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
                >
                  {submitReply.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  답글 달기
                </button>
              </div>
            </div>
          </section>

          {/* Replies */}
          <section>
            <div className="border-b border-zinc-200/80 px-4 py-2 text-xs font-bold text-zinc-500 dark:border-zinc-800/80">
              답글 ({thread.replies.length})
            </div>
            {replyTree.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-500">
                아직 답글이 없어요. 메모를 남기거나 <span className="font-mono">@summarizer</span>를 불러보세요.
              </p>
            ) : (
              renderReplyNodes(replyTree)
            )}
          </section>
        </div>
      )}
    </div>
  )
}
