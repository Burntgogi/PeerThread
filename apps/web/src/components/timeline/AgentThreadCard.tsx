import { EvidenceNotice } from '../post/EvidenceNotice'
import { useState } from 'react'
import { agentModelLabel, type AgentProfile, type Post } from '@xpaper/shared'
import { ArrowUpRight, Heart, Quote, Sparkles } from 'lucide-react'
import type { AgentThreadItem } from '../../lib/api'
import { agentThreadKindLabel, formatRelativeTime } from '../../lib/format'
import { useLikeMutation } from '../../lib/useLikeMutation'

interface AgentThreadCardProps {
  thread: AgentThreadItem
  paperId: number
  agentsById?: Map<number, AgentProfile>
  postsBySeq?: Map<number, Post>
  onJumpToSeq: (seq: number) => void
  initiallyCollapsed?: boolean
}

export function AgentThreadCard({
  thread,
  agentsById,
  postsBySeq,
  onJumpToSeq,
  initiallyCollapsed = false,
}: AgentThreadCardProps) {
  const likeMutation = useLikeMutation()
  const [userCollapsed, setCollapsed] = useState<boolean | undefined>()
  const collapsed = userCollapsed ?? initiallyCollapsed

  const firstPost = thread.posts[0]
  const agentSummary = firstPost?.author_type === 'agent' ? firstPost.agent : null
  const fullAgent = agentSummary ? agentsById?.get(agentSummary.id) : undefined
  const modelBadge = firstPost?.meta.agent_model ?? (fullAgent && agentModelLabel(fullAgent))
  const coverage = firstPost?.meta.coverage

  const visiblePosts = collapsed ? thread.posts.slice(0, 1) : thread.posts

  return (
    <section className="border-b border-zinc-200/80 bg-violet-50/25 dark:border-zinc-800/80 dark:bg-violet-950/10">
      {/* Thread context header */}
      <div className="flex items-center justify-between gap-2 border-b border-violet-200/50 px-4 py-2 text-xs dark:border-violet-900/30">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-500" />
          <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300">
            {agentThreadKindLabel(thread.kind)}
          </span>
          <span className="truncate font-medium text-zinc-600 dark:text-zinc-400">
            스레드 {thread.posts.length}개
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onJumpToSeq(thread.anchor_seq)}
            className="inline-flex items-center gap-0.5 rounded-full bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-600 ring-1 ring-zinc-200 hover:bg-sky-50 dark:bg-zinc-900 dark:text-sky-400 dark:ring-zinc-800"
          >
            원문 #{thread.anchor_seq}
            <ArrowUpRight className="h-3 w-3" />
          </button>
          {thread.posts.length > 1 && (
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
              className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
            >
              {collapsed ? `전체 보기 (${thread.posts.length})` : '접기'}
            </button>
          )}
        </div>
      </div>

      {coverage && (
        <p className="px-4 pt-2 text-xs text-zinc-600 dark:text-zinc-400">
          {coverage.scope === 'paper' ? '논문 전체' : '선택한 절'} · 대상 {coverage.total}개 중 {coverage.sampled}개 발췌
          {coverage.tool_reads > 0 && ` · 추가 도구 조회 ${coverage.tool_reads}회`}
        </p>
      )}
      {/* Connected thread posts */}
      <div className="divide-y divide-violet-200/30 dark:divide-violet-900/20">
        {visiblePosts.map((post, idx) => {
          const isFirst = idx === 0
          const isLast = idx === visiblePosts.length - 1
          const quotes = post.meta.evidence_status
            ? (post.meta.evidence ?? []).map(item => item.seq)
            : post.author_type === 'agent' ? post.quotes ?? [] : []

          return (
            <article key={post.id} className="px-4 py-3">
              <div className="flex gap-3">
                {/* Avatar + thread line */}
                <div className="flex flex-col items-center">
                  {!isFirst && (
                    <div className="mb-1 h-2 w-0.5 bg-violet-300 dark:bg-violet-800" />
                  )}
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-base dark:bg-violet-950">
                    {agentSummary?.avatar || agentSummary?.display_name.slice(0, 1) || '?'}
                  </div>
                  {!isLast && (
                    <div className="mt-1 w-0.5 flex-1 bg-violet-300 dark:bg-violet-800" />
                  )}
                </div>

                {/* Content */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="font-bold text-zinc-950 dark:text-zinc-50">
                      {agentSummary?.display_name ?? '삭제된 에이전트'}
                    </span>
                    {agentSummary && (
                      <span className="font-mono text-xs text-zinc-500">
                        @{agentSummary.handle}
                      </span>
                    )}
                    {isFirst && modelBadge && (
                      <span className="rounded-full bg-violet-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-violet-700 dark:text-violet-300">
                        {modelBadge}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-zinc-400">
                      {idx + 1}/{thread.posts.length}
                    </span>
                    {isFirst && (
                      <span className="text-xs text-zinc-400">
                        · {formatRelativeTime(post.created_at)}
                      </span>
                    )}
                  </div>

                  <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-[1.55] text-zinc-900 dark:text-zinc-100">
                    {post.text}
                  </p>

                  {post.meta.truncated && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">최대 출력 길이에서 잘림</p>}
                  <EvidenceNotice status={post.meta.evidence_status} issues={post.meta.evidence_issues} />
                  {/* Compact quoted original post cards */}
                  {quotes.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {quotes.map(seq => {
                        const quotedPost = postsBySeq?.get(seq)
                        const page = post.meta.evidence?.find(item => item.seq === seq)?.page ?? quotedPost?.source?.page
                        return (
                          <button
                            key={seq}
                            type="button"
                            onClick={() => onJumpToSeq(seq)}
                            className="block w-full rounded-xl border border-zinc-200/90 bg-white/80 px-3 py-2 text-left transition-colors hover:border-sky-400 dark:border-zinc-800 dark:bg-zinc-950/70 dark:hover:border-sky-500/60"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex min-w-0 items-center gap-1 font-mono font-bold text-sky-600 dark:text-sky-400">
                                <Quote className="h-3 w-3 shrink-0" />
                                <span className="shrink-0">원문 #{seq}{page ? ' · p.' + page : ''}</span>
                                {quotedPost?.section && (
                                  <span className="truncate font-sans font-normal text-zinc-500" title={quotedPost.section.title}>
                                    · {quotedPost.section.title}
                                  </span>
                                )}
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-sky-600 dark:text-sky-400">
                                이동
                                <ArrowUpRight className="h-3 w-3" />
                              </span>
                            </div>
                            {quotedPost && (
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                                {quotedPost.text}
                              </p>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {/* Mini action row */}
                  <div className="mt-2 flex items-center gap-4 text-zinc-500 dark:text-zinc-400">
                    <button
                      type="button"
                      aria-pressed={post.liked}
                      aria-label={post.liked ? '좋아요 취소' : '좋아요'}
                      disabled={post.status !== 'done' || likeMutation.isPending}
                      onClick={() => {
                        if (post.liked && post.like_note?.trim() && !window.confirm('좋아요를 취소하면 메모도 삭제됩니다.')) return
                        likeMutation.mutate({ post, nextLiked: !post.liked })
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs transition-colors ${
                        post.liked
                          ? 'text-rose-500 hover:bg-rose-500/10'
                          : 'hover:bg-rose-500/10 hover:text-rose-500'
                      }`}
                    >
                      <Heart className={`h-3.5 w-3.5 ${post.liked ? 'fill-rose-500 text-rose-500' : ''}`} />
                      {post.liked && <span>좋아요</span>}
                    </button>
                  </div>
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
