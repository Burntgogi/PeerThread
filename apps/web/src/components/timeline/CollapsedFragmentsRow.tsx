import { useEffect, useRef, useState } from 'react'
import type { PaperSummary, Post } from '@xpaper/shared'
import { ChevronDown, ChevronRight, Layers } from 'lucide-react'
import type { ReadTracker } from '../../lib/readTracker'
import { PostCard } from '../post/PostCard'

interface CollapsedFragmentsRowProps {
  posts: Post[]
  firstSeq: number
  lastSeq: number
  paper: Pick<PaperSummary, 'id' | 'title'> & { pdf_state?: 'kept' | 'dropped' }
  knownPostsById?: Map<number, Post>
  tracker?: ReadTracker | null
  highlightedPostId?: number | null
  onOpenThread?: (post: Post) => void
  onReplyClick?: (post: Post) => void
  onJumpToSeq?: (seq: number) => void
}

function formatFragmentPreview(text: string): string {
  const cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, '').trim()
  if (!cleaned) return '∅'
  return cleaned.length > 14 ? `${cleaned.slice(0, 13)}…` : cleaned
}

export function CollapsedFragmentsRow({
  posts,
  firstSeq,
  lastSeq,
  paper,
  knownPostsById,
  tracker,
  highlightedPostId,
  onOpenThread,
  onReplyClick,
  onJumpToSeq,
}: CollapsedFragmentsRowProps) {
  const containsHighlighted =
    highlightedPostId !== null &&
    highlightedPostId !== undefined &&
    posts.some(p => p.id === highlightedPostId)

  const [expanded, setExpanded] = useState(containsHighlighted)
  const rowRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (containsHighlighted) setExpanded(true)
  }, [containsHighlighted])

  useEffect(() => {
    if (!tracker || !rowRef.current) return
    if (!expanded) return tracker.observe(rowRef.current, lastSeq)
    const stops = Array.from(rowRef.current.querySelectorAll<HTMLElement>('[data-reading-seq]'),
      el => tracker.observe(el, Number(el.dataset.readingSeq)))
    return () => stops.forEach(stop => stop())
  }, [tracker, lastSeq, expanded, posts])

  useEffect(() => {
    if (!expanded || !containsHighlighted) return
    const frame = requestAnimationFrame(() => {
      rowRef.current?.querySelector(`[data-post-id="${highlightedPostId}"]`)?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [expanded, containsHighlighted, highlightedPostId])

  const previewTokens = posts.slice(0, 4).map(p => formatFragmentPreview(p.text))
  const remainingPreview = Math.max(0, posts.length - previewTokens.length)
  const seqLabel = firstSeq === lastSeq ? `#${firstSeq}` : `#${firstSeq}–#${lastSeq}`

  return (
    <div
      ref={rowRef}
      data-reading-seq={expanded ? undefined : lastSeq}
      data-fragment-group={`${firstSeq}-${lastSeq}`}
      className="border-b border-zinc-200/80 bg-zinc-50/70 dark:border-zinc-800/80 dark:bg-zinc-950/60"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
        className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3.5 py-2 text-left text-xs transition-colors hover:bg-zinc-100/90 dark:hover:bg-zinc-900/80"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          )}
          <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="shrink-0 font-semibold text-zinc-700 dark:text-zinc-300">
            데이터 조각 {posts.length}개
          </span>
          <span className="shrink-0 font-mono text-[11px] text-zinc-400">{seqLabel}</span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {previewTokens.map((tok, i) => (
            <span
              key={posts[i]?.id ?? i}
              className="max-w-[96px] truncate rounded-md border border-zinc-200/80 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
            >
              {tok}
            </span>
          ))}
          {remainingPreview > 0 && (
            <span className="font-mono text-[10px] text-zinc-400">+{remainingPreview}</span>
          )}
          <span className="ml-1 shrink-0 text-[11px] font-medium text-sky-600 dark:text-sky-400">
            {expanded ? '접기' : '펼치기'}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-200/70 bg-white/80 dark:border-zinc-800/70 dark:bg-black/40">
          {posts.map(post => (
            <div key={post.id} data-reading-seq={post.seq}>
              <PostCard
                post={post}
                paper={paper}
                knownPostsById={knownPostsById}
                highlighted={highlightedPostId === post.id}
                onOpenThread={onOpenThread}
                onReplyClick={onReplyClick}
                onJumpToSeq={onJumpToSeq}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
