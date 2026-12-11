import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import type { AgentProfile, Post, TimelinePage as TimelinePageData } from '@xpaper/shared'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  List,
  Loader2,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import {
  api,
  formatApiError,
  isConflictCode,
  pdfPageUrl,
  type AgentThreadKindValue,
} from '../lib/api'
import { agentThreadKindLabel, ingestStageLabel, jobStatusLabel } from '../lib/format'
import { queryKeys } from '../lib/queryKeys'
import { ReadTracker, readingOrigin } from '../lib/readTracker'
import { useStreamStore } from '../lib/streamStore'
import { useUiStore } from '../lib/uiStore'
import { PostCard } from '../components/post/PostCard'
import { AgentThreadCard } from '../components/timeline/AgentThreadCard'
import { AgentThreadModal } from '../components/timeline/AgentThreadModal'
import { BatchDivider } from '../components/timeline/BatchDivider'
import { CollapsedFragmentsRow } from '../components/timeline/CollapsedFragmentsRow'
import { PreviewSheet } from '../components/timeline/PreviewSheet'
import { PinnedMedia } from '../components/timeline/PinnedMedia'
import { EndCard } from '../components/timeline/EndCard'
import { OutlineDrawer } from '../components/timeline/OutlineDrawer'
import { RevealButton } from '../components/timeline/RevealButton'
import { groupTimelineBatchPosts, type GroupedFeedEntry } from '../lib/timelineNoise'

type FeedItem =
  | GroupedFeedEntry
  | {
      kind: 'divider'
      key: string
      firstSeq: number
      lastSeq: number
      showReflectionCue: boolean
    }

const scrollSeekConfiguration = {
  enter: (velocity: number) => Math.abs(velocity) > 1600,
  exit: (velocity: number) => Math.abs(velocity) < 500,
}

function ScrollSeekPlaceholder({ height }: { height: number }) {
  return <div aria-hidden="true" style={{ height }} className="border-b border-zinc-200 dark:border-zinc-800" />
}

const INITIAL_FIRST_ITEM_INDEX = 100_000

function ThreadJobStatus({ postId }: { postId: number }) {
  const status = useStreamStore(s => s.streams[postId]?.statusText)
  return <span>{status ?? '논문을 읽고 스레드를 구성하는 중…'}</span>
}

function ObservedPostRow({
  item,
  paper,
  knownPostsById,
  tracker,
  focused,
  highlighted,
  onOpenThread,
  onReplyClick,
  onJumpToSeq,
}: {
  item: Extract<FeedItem, { kind: 'post' }>
  paper: { id: number; title: string; pdf_state: 'kept' | 'dropped' }
  knownPostsById: Map<number, Post>
  tracker: ReadTracker | null
  focused: boolean
  highlighted: boolean
  onOpenThread: (post: Post) => void
  onReplyClick: (post: Post) => void
  onJumpToSeq: (seq: number) => void
}) {
  const rowRef = useRef<HTMLDivElement | null>(null)
  const seq = item.post.seq

  useEffect(() => {
    if (!tracker || seq === null) return
    return tracker.observe(rowRef.current, seq)
  }, [tracker, seq])

  return (
    <div ref={rowRef} data-reading-seq={seq}>
      <PostCard
        post={item.post}
        paper={paper}
        knownPostsById={knownPostsById}
        focused={focused}
        highlighted={highlighted}
        showThreadLineUp={item.showThreadLineUp}
        showThreadLineDown={item.showThreadLineDown}
        onOpenThread={onOpenThread}
        onReplyClick={onReplyClick}
        onJumpToSeq={onJumpToSeq}
      />
    </div>
  )
}

export function TimelinePage() {
  const { id } = useParams<{ id: string }>()
  return <PaperTimeline key={id} paperId={Number(id)} />
}

function PaperTimeline({ paperId }: { paperId: number }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const pin = Number(searchParams.get('pin'))
  const jumpSeqParam = searchParams.get('seq')
  const requested = Number(jumpSeqParam) > 0 ? Number(jumpSeqParam) : null
  const explicitPeek = Number(searchParams.get('peek')) || null
  const resumeRequested = searchParams.has('resume')
  const location = useLocation()
  const origin: ReturnType<typeof readingOrigin> | undefined = location.state?.readingOrigin
  const enteredWithLink = useRef(Boolean(requested || explicitPeek))
  const [returnedTo, setReturnedTo] = useState<number | null>(null)
  const returnViewportTop = useRef<number | null>(null)
  const positioned = useRef<number | null>(null)
  const [settledTarget, setSettledTarget] = useState<number | null>(null)

  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const outlineOpen = useUiStore(s => s.outlineOpen)
  const setOutlineOpen = useUiStore(s => s.setOutlineOpen)
  const setLastPaperId = useUiStore(s => s.setLastPaperId)
  const sessionBatchesOpened = useUiStore(s => s.sessionBatchesOpened)
  const sessionUnlikedBatches = useUiStore(s => s.sessionUnlikedBatches)
  const recordBatchOpened = useUiStore(s => s.recordBatchOpened)
  const ingest = useStreamStore(s => s.ingest[paperId])
  const activeThreadJobs = useStreamStore(s => s.agentThreadJobs[paperId])
  const arrivedPill = useStreamStore(s => s.arrivedThreadPill[paperId])
  const clearArrivedThreadPill = useStreamStore(s => s.clearArrivedThreadPill)
  const removeAgentThreadJob = useStreamStore(s => s.removeAgentThreadJob)
  const updateAgentThreadJob = useStreamStore(s => s.updateAgentThreadJob)

  const virtuosoRef = useRef<VirtuosoHandle | null>(null)
  const agentThreadsRef = useRef<HTMLDivElement | null>(null)
  const [firstItemIndex, setFirstItemIndex] = useState(INITIAL_FIRST_ITEM_INDEX)
  const [nextPreview, setNextPreview] = useState<{
    section_title: string
    figures: number
    equations: number
  } | null>(null)
  const [showFloatingPill, setShowFloatingPill] = useState(false)
  const [focusedPostId, setFocusedPostId] = useState<number | null>(null)
  const [highlightedPostId, setHighlightedPostId] = useState<number | null>(null)
  const [threadModalState, setThreadModalState] = useState<{
    open: boolean
    kind: AgentThreadKindValue
    sectionId: number | null
  }>({ open: false, kind: 'key_points', sectionId: null })
  const autoRevealedRef = useRef<string | null>(null)

  useEffect(() => {
    if (Number.isFinite(paperId)) setLastPaperId(paperId)
  }, [paperId, setLastPaperId])

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: async () => (await api.request('settings')).data,
  })

  const { data: agents = [] } = useQuery({
    queryKey: queryKeys.agents(),
    queryFn: async () => (await api.request('agents')).data.items,
  })

  const agentsById = useMemo(
    () => new Map<number, AgentProfile>(agents.map(a => [a.id, a])),
    [agents],
  )

  const { data: paper, isLoading: paperLoading, isError: paperError } = useQuery({
    queryKey: queryKeys.paper(paperId),
    queryFn: async () => (await api.request('getPaper', { params: { id: String(paperId) } })).data,
    enabled: Number.isFinite(paperId),
  })

  const { data: outline } = useQuery({
    queryKey: queryKeys.outline(paperId, paper?.revision),
    queryFn: async () => (await api.request('outline', { params: { id: String(paperId) } })).data,
    enabled: Boolean(paper && paper.status === 'ready'),
  })

  const peekSeq = explicitPeek ?? (paper && requested && requested > paper.revealed_seq ? requested : null)
  const jumpSeq = requested && paper && requested <= paper.revealed_seq ? requested : null
  // Freeze the home bookmark in the URL; later progress events must not scroll the reader again.
  useEffect(() => {
    if (resumeRequested && !requested && paper?.resume) setSearchParams({ resume: '1', seq: String(paper.resume.seq) }, { replace: true })
  }, [resumeRequested, requested, paper?.resume, setSearchParams])
  const revision = paper?.revision ?? 0
  const timelineKey = [...queryKeys.timeline(paperId, revision), jumpSeq ?? 0]

  const timelineQuery = useInfiniteQuery({
    queryKey: timelineKey,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.request('timeline', {
        params: { id: String(paperId) },
        signal,
        query: {
          revision: paper ? String(paper.revision) : undefined,
          cursor: pageParam,
          limit: '5', until_seq: jumpSeq ? String(jumpSeq) : undefined,
        },
      })
      return data
    },
    placeholderData: data => data?.pages[0]?.revision === revision ? data : undefined,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: lastPage => lastPage.next_cursor ?? undefined,
    enabled: Boolean(paper && paper.status === 'ready' && paper.revealed_seq > 0),
    maxPages: 20,
    // A numbered jump can contain many of the same batches as the main feed.
    gcTime: jumpSeq ? 0 : 5 * 60_000,
  })

  const [tracker, setTracker] = useState<ReadTracker | null>(null)
  const readyRevision = paper?.status === 'ready' ? paper.revision : null
  useEffect(() => {
    if (readyRevision === null) return
    const instance = new ReadTracker(paperId, readyRevision, paper?.read_seq ?? 0, () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.paper(paperId) })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
    })
    setTracker(instance)
    return () => instance.destroy()
  }, [paperId, readyRevision, queryClient])
  useEffect(() => {
    if (!paper || !tracker) return
    tracker.updateContext(paper.revision, paper.read_seq)
    tracker.setPaused(Boolean(peekSeq || outlineOpen || threadModalState.open ||
      (resumeRequested && !requested) || (jumpSeq && settledTarget !== jumpSeq)))
  }, [tracker, paper, peekSeq, outlineOpen, threadModalState.open, resumeRequested, requested, jumpSeq, settledTarget])

  const timelineMode = settings?.timeline.mode ?? 'stack'
  const batchSize = settings?.timeline.batch_size ?? 30

  const revealMutation = useMutation({
    mutationFn: async (vars: { revision: number; afterSeq: number; count?: number }) => {
      const { data } = await api.request('reveal', {
        params: { id: String(paperId) },
        body: {
          revision: vars.revision,
          after_seq: vars.afterSeq,
          count: vars.count,
        },
      })
      return data
    },
    onSuccess: (data, vars) => {
      setNextPreview(data.next_preview)
      if (data.batch && vars.afterSeq > 0) {
        recordBatchOpened()
      }
      queryClient.setQueryData(queryKeys.paper(paperId), (old: typeof paper | undefined) =>
        old && old.revision === data.revision
          ? {
              ...old,
              revealed_seq: Math.max(old.revealed_seq, data.revealed_seq),
              revision: data.revision,
            }
          : old,
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.today() })

      if (data.batch && data.posts.length > 0) {
        const newBatch = { ...data.batch, posts: data.posts }
        const existing = queryClient.getQueryData<InfiniteData<TimelinePageData>>(
          [...queryKeys.timeline(paperId, data.revision), 0],
        )
        const alreadyInCache = existing?.pages.some(p =>
          p.batches.some(b => b.first_seq === newBatch.first_seq),
        )

        if (existing && !alreadyInCache) {
          if (timelineMode === 'stack') {
            const groupedCount = groupTimelineBatchPosts(newBatch.posts).length
            setFirstItemIndex(prev => prev - (groupedCount + 1))
          }
          queryClient.setQueryData<InfiniteData<TimelinePageData>>(
            [...queryKeys.timeline(paperId, data.revision), 0],
            old => {
              if (!old) return old
              const [firstPage, ...rest] = old.pages
              return {
                ...old,
                pages: [
                  {
                    ...firstPage,
                    revealed_seq: data.revealed_seq,
                    batches: [newBatch, ...firstPage.batches],
                  },
                  ...rest,
                ],
              }
            },
          )
          requestAnimationFrame(() => {
            if (timelineMode === 'stack') {
              virtuosoRef.current?.scrollToIndex({ index: 0, align: 'start', behavior: 'smooth' })
            }
          })
        } else if (!existing) {
          void queryClient.invalidateQueries({
            queryKey: [...queryKeys.timeline(paperId, data.revision), 0],
          })
        }
      }
    },
    onError: err => {
      if (isConflictCode(err, 'stale_revision') || isConflictCode(err, 'cursor_conflict')) {
        pushToast('논문 상태가 변경되어 타임라인을 새로고침합니다.', 'info')
        void queryClient.invalidateQueries({ queryKey: queryKeys.paper(paperId) })
        void queryClient.invalidateQueries({ queryKey: ['timeline', paperId] })
        return
      }
      pushToast(formatApiError(err, '다음 묶음을 열지 못했습니다.'), 'error')
    },
  })

  // Auto-reveal first batch on initial visit when revealed_seq === 0
  useEffect(() => {
    if (!paper || paper.status !== 'ready' || paper.post_count === 0) return
    if (paper.revealed_seq > 0 || peekSeq) return
    const key = `${paper.id}:${paper.revision}`
    if (autoRevealedRef.current === key) return
    autoRevealedRef.current = key
    revealMutation.mutate({ revision: paper.revision, afterSeq: 0, count: batchSize })
  }, [paper, batchSize, revealMutation, peekSeq])

  const completionMutation = useMutation({
    mutationFn: async (finished: boolean) => {
      const { data } = await api.request('completion', {
        params: { id: String(paperId) },
        body: { revision: paper!.revision, finished },
      })
      return data
    },
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.paper(paperId), updated)
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      pushToast(
        updated.finished_at ? '논문 읽기를 완료로 표시했습니다.' : '완료 표시를 해제했습니다.',
        'success',
      )
    },
    onError: err => {
      if (isConflictCode(err, 'stale_revision')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.paper(paperId) })
      }
      pushToast(formatApiError(err), 'error')
    },
  })

  const cancelThreadJob = useMutation({
    mutationFn: async (jobId: number) =>
      (await api.request('cancelJob', { params: { id: String(jobId) } })).data,
    onSuccess: job => {
      updateAgentThreadJob(paperId, job.id, { status: 'cancelled' })
      pushToast('에이전트 스레드 생성을 취소했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const retryThreadJob = useMutation({
    mutationFn: async (oldJobId: number) => ({
      oldJobId,
      newJob: (
        await api.request('retryJob', {
          params: { id: String(oldJobId) },
          body: { request_id: crypto.randomUUID() },
        })
      ).data,
    }),
    onSuccess: ({ oldJobId, newJob }) => {
      updateAgentThreadJob(paperId, oldJobId, {
        jobId: newJob.id,
        status: newJob.status,
        error: null,
        errorCode: null,
      })
      pushToast('스레드 생성을 다시 요청했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  // Deduplicated batches across all loaded pages
  const orderedBatches = useMemo(() => {
    const pages = timelineQuery.data?.pages ?? []
    const seen = new Set<number>()
    const batches: TimelinePageData['batches'] = []
    for (const p of pages) {
      for (const b of p.batches) {
        if (!seen.has(b.first_seq)) {
          seen.add(b.first_seq)
          batches.push(b)
        }
      }
    }
    batches.sort((a, b) =>
      timelineMode === 'stack' ? b.first_seq - a.first_seq : a.first_seq - b.first_seq,
    )
    return batches
  }, [timelineQuery.data, timelineMode])

  const agentThreads = useMemo(
    () => timelineQuery.data?.pages[0]?.agent_threads ?? [],
    [timelineQuery.data],
  )

  // Fast lookups for embedded quote-tweet media cards & quoted original seq posts
  const { knownPostsById, postsBySeq } = useMemo(() => {
    const byId = new Map<number, Post>()
    const bySeq = new Map<number, Post>()
    for (const batch of orderedBatches) {
      for (const p of batch.posts) {
        byId.set(p.id, p)
        if (p.author_type === 'paper') bySeq.set(p.seq, p)
      }
    }
    return { knownPostsById: byId, postsBySeq: bySeq }
  }, [orderedBatches])

  const feedItems = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = []
    orderedBatches.forEach((batch, batchIdx) => {
      const grouped = groupTimelineBatchPosts(batch.posts)
      items.push(...grouped)
      items.push({
        kind: 'divider',
        key: `div-${batch.first_seq}-${batch.last_seq}`,
        firstSeq: batch.first_seq,
        lastSeq: batch.last_seq,
        showReflectionCue: batchIdx === 0 && sessionUnlikedBatches >= 3,
      })
    })
    return items
  }, [orderedBatches, sessionUnlikedBatches])

  const jumpIndex = jumpSeq ? feedItems.findIndex(item => item.kind === 'post' ? item.post.seq === jumpSeq :
    item.kind === 'fragments' && item.posts.some(post => post.seq === jumpSeq)) : -1

  useEffect(() => {
    if (!jumpSeq) {
      positioned.current = null
      setSettledTarget(null)
      return
    }
    if (timelineQuery.isPlaceholderData || positioned.current === jumpSeq || !virtuosoRef.current) return
    if (jumpIndex < 0) return
    const item = feedItems[jumpIndex]
    const post = item.kind === 'post' ? item.post : item.kind === 'fragments' ? item.posts.find(p => p.seq === jumpSeq) : null
    setHighlightedPostId(post?.id ?? null)
    const top = returnViewportTop.current
    let attempts = 0
    let frame = 0
    const place = () => {
      const row = document.querySelector<HTMLElement>(`main [data-reading-seq="${jumpSeq}"]`)
      if (row?.getClientRects().length) {
        const rect = row.getBoundingClientRect()
        window.scrollBy({ top: rect.top - (top ?? Math.max(80, (window.innerHeight - rect.height) / 2)), behavior: 'instant' })
        const next = row.getBoundingClientRect()
        if (next.bottom > 0 && next.top < window.innerHeight) {
          positioned.current = jumpSeq
          returnViewportTop.current = null
          setSettledTarget(jumpSeq)
          return
        }
      }
      if (++attempts % 10 === 1) virtuosoRef.current?.scrollToIndex({ index: jumpIndex, align: 'center', behavior: 'auto' })
      if (attempts < 90) frame = requestAnimationFrame(place)
    }
    frame = requestAnimationFrame(place)
    return () => cancelAnimationFrame(frame)
  }, [jumpSeq, jumpIndex, feedItems, timelineQuery.isPlaceholderData])
  useEffect(() => {
    if (!highlightedPostId) return
    const timer = setTimeout(() => setHighlightedPostId(null), 2800)
    return () => clearTimeout(timer)
  }, [highlightedPostId])

  const newestBatchItemCount = useMemo(
    () => (orderedBatches[0] ? groupTimelineBatchPosts(orderedBatches[0].posts).length : 0),
    [orderedBatches],
  )
  const remaining = paper ? Math.max(0, paper.post_count - paper.revealed_seq) : 0
  const caughtUp = Boolean(
    paper && paper.status === 'ready' && paper.post_count > 0 && remaining === 0,
  )

  const handleReveal = useCallback(() => {
    if (!paper || revealMutation.isPending || remaining <= 0) return
    if (jumpSeq !== null) {
      setSearchParams({})
    }
    revealMutation.mutate({ revision: paper.revision, afterSeq: paper.revealed_seq, count: batchSize })
  }, [paper, revealMutation, remaining, jumpSeq, setSearchParams, batchSize])

  const handleJumpToSeq = useCallback((seq: number) => {
    if (paper && seq > paper.revealed_seq) {
      setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('peek', String(seq)); return next }, {
        state: { ...location.state, inPaperPreview: true },
      })
      return
    }
    setReturnedTo(null)
    setSearchParams({ seq: String(seq) }, { state: { readingOrigin: origin ?? readingOrigin() } })
  }, [paper, location.state, origin, setSearchParams])

  const closePeek = () => {
    if (location.state?.inPaperPreview || (enteredWithLink.current && !origin && !jumpSeq && window.history.state?.idx > 0)) {
      navigate(-1)
      return
    }
    if (!paper?.revealed_seq && enteredWithLink.current) {
      navigate('/', { replace: true })
      return
    }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (explicitPeek) next.delete('peek')
      else next.delete('seq')
      return next
    }, { replace: true })
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (peekSeq !== null || outlineOpen || threadModalState.open || e.defaultPrevented) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.closest('a, button, dialog, [role="dialog"]') ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      const key = e.key.toLowerCase()
      if (key === 'n') {
        e.preventDefault()
        handleReveal()
        return
      }
      if (!['j', 'k', 'l', 'm', 'r', 'enter'].includes(key)) return
      const current = readingOrigin(focusedPostId)

      if (key === 'j' || key === 'k') {
        e.preventDefault()
        const seq = current.seq
        const currentIdx = seq === null ? -1 : feedItems.findIndex(item =>
          item.kind === 'post' ? item.post.seq === seq :
            item.kind === 'fragments' && item.firstSeq <= seq && item.lastSeq >= seq)
        const step = key === 'j' ? 1 : -1
        for (let index = currentIdx < 0 ? 0 : currentIdx + step; index >= 0 && index < feedItems.length; index += step) {
          const next = feedItems[index]
          if (next.kind === 'post') {
            setFocusedPostId(next.post.id)
            virtuosoRef.current?.scrollToIndex({
              index,
              align: 'center',
              behavior: 'auto',
            })
            break
          }
        }
        return
      }

      if (!current.postId || e.repeat) return
      e.preventDefault()
      if (key === 'l' || key === 'm') {
        const action = key === 'l' ? 'like' : 'note'
        document.querySelector<HTMLButtonElement>(
          `main [data-reading-seq="${current.seq}"] > [data-post-id="${current.postId}"] [data-post-action="${action}"]`,
        )?.click()
      } else {
        navigate(`/posts/${current.postId}`, { state: { focusComposer: key === 'r' } })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [feedItems, focusedPostId, handleReveal, navigate, peekSeq, outlineOpen, threadModalState.open])

  if (paperLoading) {
    return (
      <div className="flex justify-center py-20 text-zinc-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    )
  }

  if (paperError || !paper) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-zinc-500">논문을 찾을 수 없습니다.</p>
        <Link to="/" className="mt-3 inline-block text-sm font-semibold text-sky-500 hover:underline">
          홈으로 돌아가기
        </Link>
      </div>
    )
  }

  const readPct = paper.post_count > 0 ? Math.round((paper.read_seq / paper.post_count) * 100) : 0
  const revealedPct =
    paper.post_count > 0 ? Math.round((paper.revealed_seq / paper.post_count) * 100) : 0

  return (
    <div className="relative">
      {/* Sticky Top Header */}
      {pin > 0 && Number.isSafeInteger(pin) && <PinnedMedia key={pin} paper={paper} postId={pin} onClose={() => {
        const next = new URLSearchParams(searchParams)
        next.delete('pin')
        setSearchParams(next, { replace: true, state: location.state })
      }} />}
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div className="flex items-center gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="뒤로"
            className="rounded-full p-2 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-extrabold leading-tight">{paper.title}</h1>
            <p className="text-[11px] text-zinc-500">
              {paper.status === 'ready'
                ? `읽음 ${paper.read_seq}/${paper.post_count} (${readPct}%) · 열림 ${paper.revealed_seq}/${paper.post_count}${paper.finished_at ? ' · 완독' : ''}`
                : paper.status === 'ingesting'
                  ? '분석 중…'
                  : '분석 실패'}
            </p>
          </div>

          {paper.status === 'ready' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={paper.ai_policy === 'blocked'}
                onClick={() =>
                  setThreadModalState({ open: true, kind: 'key_points', sectionId: null })
                }
                title={paper.ai_policy === 'blocked' ? '이 논문의 AI 사용이 차단되어 있습니다' : '에이전트에게 스레드 요청'}
                className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2.5 py-1 text-xs font-bold text-violet-700 hover:bg-violet-500/20 disabled:opacity-50 dark:text-violet-300"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">스레드 요청</span>
              </button>
              {paper.pdf_state === 'kept' && (
                <a
                  href={pdfPageUrl(paper.id, 1)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="원본 PDF 열기"
                  className="rounded-full p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setOutlineOpen(true)}
                title="목차 열기"
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                <List className="h-3.5 w-3.5" />
                목차
              </button>
            </div>
          )}
        </div>

        {/* Dual Progress Bar (revealed + read) */}
        {paper.status === 'ready' && (
          <div className="relative h-1 w-full bg-zinc-200 dark:bg-zinc-800">
            <div
              className="absolute inset-y-0 left-0 bg-sky-300/70 transition-all duration-300 dark:bg-sky-900"
              style={{ width: `${revealedPct}%` }}
            />
            <div
              className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                paper.finished_at ? 'bg-emerald-500' : 'bg-sky-500'
              }`}
              style={{ width: `${readPct}%` }}
            />
          </div>
        )}
      </header>

      {/* New Agent Thread Arrived Pill (mutual's new thread) */}
      {paper.status === 'ready' && arrivedPill && arrivedPill.count > 0 && (
        <div className="pointer-events-none fixed top-16 left-1/2 z-30 -translate-x-1/2">
          <button
            type="button"
            onClick={() => {
              if (jumpSeq !== null) setSearchParams({})
              clearArrivedThreadPill(paperId)
              void queryClient.invalidateQueries({ queryKey: ['timeline', paperId] })
              requestAnimationFrame(() => {
                agentThreadsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              })
            }}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-2 text-xs font-bold text-white shadow-lg ring-2 ring-white transition-transform hover:scale-105 hover:bg-violet-700 dark:ring-black"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <Sparkles className="h-3.5 w-3.5" />
            {arrivedPill.latestHandle ? `@${arrivedPill.latestHandle}의 ` : ''}새 스레드{' '}
            {arrivedPill.count}개 도착
          </button>
        </div>
      )}

      {/* Floating +30 pill when user reaches end of newest batch */}
      {paper.status === 'ready' &&
        !arrivedPill &&
        showFloatingPill &&
        remaining > 0 &&
        jumpSeq === null && (
          <div className="pointer-events-none fixed top-16 left-1/2 z-30 -translate-x-1/2">
            <button
              type="button"
              disabled={revealMutation.isPending}
              onClick={handleReveal}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-lg ring-2 ring-white transition-transform hover:scale-105 hover:bg-sky-600 dark:ring-black"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              <Sparkles className="h-3.5 w-3.5" />
              게시물 {Math.min(batchSize, remaining)}개 더 보기
            </button>
          </div>
        )}

      {/* Non-ready ingesting / failed states */}
      {paper.status === 'ingesting' && (
        <div className="p-8 text-center">
          <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-sky-500" />
          <h2 className="text-base font-bold">
            {ingest ? ingestStageLabel(ingest.stage) : '논문을 분석하고 있어요'}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">완료되면 자동으로 타임라인이 열립니다.</p>
          <div className="mx-auto mt-4 h-2 max-w-xs overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div
              className="h-full rounded-full bg-sky-500 transition-all duration-300"
              style={{ width: `${Math.max(8, Math.round((ingest?.progress ?? 0.08) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {paper.status === 'failed' && (
        <div className="p-8 text-center">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-rose-500" />
          <h2 className="text-base font-bold">논문 분석에 실패했습니다</h2>
          <p className="mt-1 text-sm text-rose-600 dark:text-rose-400">
            {paper.error ?? paper.error_code ?? 'PDF에서 텍스트를 추출하지 못했습니다.'}
          </p>
          <Link
            to="/"
            className="mt-4 inline-block rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
          >
            홈으로 돌아가기
          </Link>
        </div>
      )}

      {paper.status === 'ready' && peekSeq && (
        <PreviewSheet paper={paper} seq={peekSeq} revision={paper.revision} onClose={closePeek}
          onJump={seq => setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('peek', String(seq)); return next }, { replace: true, state: location.state })} />
      )}
      {jumpSeq && !resumeRequested && returnedTo !== jumpSeq && (
        <button type="button" className="sticky top-14 z-10 rounded-full bg-sky-50 px-4 py-2 text-sm font-semibold text-sky-700 dark:bg-sky-950"
          onClick={() => {
            const previous = origin
            returnViewportTop.current = previous?.viewportTop ?? null
            setSearchParams(previous?.seq ? { seq: String(previous.seq) } : {})
            setReturnedTo(previous?.seq ?? null)
            if (previous && !previous.seq) requestAnimationFrame(() => window.scrollTo({ top: previous.y, behavior: 'instant' }))
          }}>{origin?.seq ? `출발한 #${origin.seq}로 돌아가기` : origin ? '출발한 위치로 돌아가기' : '전체 타임라인으로'}</button>
      )}

      {paper.status === 'ready' && (
        <div>
          {jumpSeq && orderedBatches.length > 0 && orderedBatches.every(batch => batch.last_seq < paper.revealed_seq) && (
            <button type="button" className="mx-4 my-2 text-sm font-semibold text-sky-600" onClick={() => setSearchParams({})}>
              최근 열린 묶음 보기
            </button>
          )}
          {/* Top Reveal Button or EndCard in stack mode */}
          {timelineMode === 'stack' &&
            (caughtUp ? (
              <EndCard
                paper={paper}
                isPending={completionMutation.isPending}
                onToggleComplete={() => completionMutation.mutate(paper.finished_at === null)}
              />
            ) : (
              <RevealButton
                remaining={remaining}
                batchSize={batchSize}
                nextPreview={nextPreview}
                isPending={revealMutation.isPending}
                sessionBatchesOpened={sessionBatchesOpened}
                onReveal={handleReveal}
              />
            ))}

          {paper.warnings.length > 0 && (
            <div className="border-b border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              추출 참고: {paper.warnings.join(' · ')}
            </div>
          )}

          {/* Active (in-progress / failed) Agent Thread jobs */}
          {activeThreadJobs && activeThreadJobs.length > 0 && (
            <div className="divide-y divide-violet-200/60 border-b border-violet-200 bg-violet-50/50 dark:divide-violet-900/40 dark:border-violet-900/50 dark:bg-violet-950/20">
              {activeThreadJobs.map(tj => {
                const isActive = tj.status === 'queued' || tj.status === 'running'
                const canRetry =
                  tj.status === 'failed' || tj.status === 'cancelled' || tj.status === 'timeout'
                return (
                  <div key={tj.jobId} className="flex items-start gap-3 px-4 py-3 text-xs">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-base dark:bg-violet-950">
                      {tj.agentAvatar || tj.agentDisplayName.slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold">{tj.agentDisplayName}</span>
                        <span className="font-mono text-zinc-500">@{tj.agentHandle}</span>
                        <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                          {agentThreadKindLabel(tj.kind)}
                        </span>
                        <span className="text-zinc-400">· {jobStatusLabel(tj.status)}</span>
                      </div>

                      {isActive ? (
                        <div className="mt-1.5 flex items-center gap-2 text-violet-700 dark:text-violet-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <ThreadJobStatus postId={tj.placeholderPostId} />
                        </div>
                      ) : (
                        <p className="mt-1 text-rose-600 dark:text-rose-400">
                          {tj.error ?? '스레드를 완성하지 못했습니다.'}
                          {tj.errorCode ? ` (${tj.errorCode})` : ''}
                        </p>
                      )}

                      <div className="mt-2 flex items-center gap-2">
                        {isActive && (
                          <button
                            type="button"
                            onClick={() => cancelThreadJob.mutate(tj.jobId)}
                            className="inline-flex items-center gap-1 rounded-full border border-zinc-300 bg-white px-2.5 py-0.5 font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                            취소
                          </button>
                        )}
                        {canRetry && (
                          <>
                            <button
                              type="button"
                              onClick={() => retryThreadJob.mutate(tj.jobId)}
                              className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 font-semibold text-sky-600 dark:text-sky-400"
                            >
                              <RefreshCw className="h-2.5 w-2.5" />
                              다시 시도
                            </button>
                            <button
                              type="button"
                              onClick={() => removeAgentThreadJob(paperId, tj.jobId)}
                              className="inline-flex items-center gap-0.5 text-zinc-400 hover:text-zinc-600"
                            >
                              <X className="h-3 w-3" />
                              닫기
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Completed Agent Threads (newest first, above original batches) */}
          {agentThreads.length > 0 && (
            <div ref={agentThreadsRef}>
              {agentThreads.map((thread, index) => (
                <AgentThreadCard
                  initiallyCollapsed={index > 0}
                  key={thread.id}
                  thread={thread}
                  paperId={paperId}
                  agentsById={agentsById}
                  postsBySeq={postsBySeq}
                  onJumpToSeq={handleJumpToSeq}
                />
              ))}
            </div>
          )}

          {(timelineQuery.isLoading && feedItems.length === 0) || (jumpSeq && timelineQuery.isPlaceholderData) ? (
            <div className="flex justify-center py-12 text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            <Virtuoso
              key={jumpSeq ?? 'timeline'}
              ref={virtuosoRef}
              useWindowScroll
              initialTopMostItemIndex={jumpIndex >= 0 ? { index: jumpIndex, align: 'center' } : 0}
              scrollSeekConfiguration={scrollSeekConfiguration}
              firstItemIndex={firstItemIndex}
              data={feedItems}
              computeItemKey={(_idx, item) => item.key}
              rangeChanged={({ endIndex }) => {
                if (timelineMode === 'stack' && newestBatchItemCount > 0) {
                  const relativeEnd = endIndex - firstItemIndex
                  setShowFloatingPill(relativeEnd >= newestBatchItemCount - 1)
                }
              }}
              itemContent={(_index, item) => {
                if (item.kind === 'divider') {
                  return (
                    <BatchDivider
                      firstSeq={item.firstSeq}
                      lastSeq={item.lastSeq}
                      showReflectionCue={item.showReflectionCue}
                    />
                  )
                }
                if (item.kind === 'fragments') {
                  return (
                    <CollapsedFragmentsRow
                      posts={item.posts}
                      firstSeq={item.firstSeq}
                      lastSeq={item.lastSeq}
                      paper={paper}
                      knownPostsById={knownPostsById}
                      tracker={tracker}
                      highlightedPostId={highlightedPostId}
                      onOpenThread={p => navigate(`/posts/${p.id}`)}
                      onReplyClick={p => navigate(`/posts/${p.id}`, { state: { focusComposer: true } })}
                      onJumpToSeq={handleJumpToSeq}
                    />
                  )
                }
                return (
                  <ObservedPostRow
                    item={item}
                    paper={paper}
                    knownPostsById={knownPostsById}
                    tracker={tracker}
                    focused={focusedPostId === item.post.id}
                    highlighted={highlightedPostId === item.post.id}
                    onOpenThread={p => navigate(`/posts/${p.id}`)}
                    onReplyClick={p => navigate(`/posts/${p.id}`, { state: { focusComposer: true } })}
                    onJumpToSeq={handleJumpToSeq}
                  />
                )
              }}
              components={{
                ScrollSeekPlaceholder,
                Footer: () => (
                  <div>
                    {timelineMode === 'append' &&
                      (caughtUp ? (
                        <EndCard
                          paper={paper}
                          isPending={completionMutation.isPending}
                          onToggleComplete={() =>
                            completionMutation.mutate(paper.finished_at === null)
                          }
                        />
                      ) : (
                        <RevealButton
                          remaining={remaining}
                          batchSize={batchSize}
                          nextPreview={nextPreview}
                          isPending={revealMutation.isPending}
                          sessionBatchesOpened={sessionBatchesOpened}
                          onReveal={handleReveal}
                        />
                      ))}

                    {timelineQuery.hasNextPage && (
                      <div className="border-b border-zinc-200/80 p-4 text-center dark:border-zinc-800/80">
                        <button
                          type="button"
                          disabled={timelineQuery.isFetchingNextPage}
                          onClick={() => void timelineQuery.fetchNextPage()}
                          className="inline-flex items-center gap-2 rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
                        >
                          {timelineQuery.isFetchingNextPage && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          이전 열린 묶음 불러오기
                        </button>
                      </div>
                    )}

                    {paper.finished_at && (
                      <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-4 w-4" />
                        읽기 완료된 논문입니다
                      </div>
                    )}
                  </div>
                ),
              }}
            />
          )}
        </div>
      )}

      {outline && (
        <OutlineDrawer
          open={outlineOpen}
          paper={paper}
          sections={outline.sections}
          onSelectSeq={handleJumpToSeq}
          onRequestSectionThread={sectionId =>
            setThreadModalState({ open: true, kind: 'section_summary', sectionId })
          }
          onClose={() => setOutlineOpen(false)}
        />
      )}

      {threadModalState.open && paper.status === 'ready' && (
        <AgentThreadModal
          paperId={paper.id}
          sections={outline?.sections ?? []}
          initialKind={threadModalState.kind}
          initialSectionId={threadModalState.sectionId}
          onClose={() => setThreadModalState(s => ({ ...s, open: false }))}
        />
      )}
    </div>
  )
}
