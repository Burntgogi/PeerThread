import { EvidenceNotice } from './EvidenceNotice'
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { agentModelLabel, type AgentProfile, type Media, type PaperSummary, type Post } from '@xpaper/shared'
import {
  BookmarkPlus,
  ExternalLink,
  FileCode2,
  Heart,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  NotebookPen,
  RefreshCw,
  Sigma,
  Square,
  Table2,
  Trash2,
} from 'lucide-react'
import { pdfPageUrl } from '../../lib/api'
import { formatRelativeTime, paperInitial, shortTitle } from '../../lib/format'
import { useStreamStore } from '../../lib/streamStore'
import { useLikeMutation } from '../../lib/useLikeMutation'
import { CollectionPicker } from '../common/CollectionPicker'
import { splitCitationText } from '../../lib/citationText'
import { CitationPopover } from './CitationPopover'
import { MediaPostCard } from './MediaPostCard'
import { FormulaSource } from './FormulaSource'
import { LikeNoteEditor } from './LikeNoteEditor'
import { QuotedMediaCard } from './QuotedMediaCard'

const Markdown = lazy(() => import('../common/Markdown').then(m => ({ default: m.Markdown })))

interface PostCardProps {
  post: Post
  paper?: Pick<PaperSummary, 'id' | 'title'> & { pdf_state?: 'kept' | 'dropped' }
  agentsById?: Map<number, AgentProfile>
  knownPostsById?: Map<number, Post>
  focal?: boolean
  focused?: boolean
  highlighted?: boolean
  showThreadLineUp?: boolean
  showThreadLineDown?: boolean
  onOpenThread?: (post: Post) => void
  onReplyClick?: (post: Post) => void
  onDeletePost?: (post: Post) => void
  onCancelJob?: (jobId: number) => void
  onRetryJob?: (jobId: number) => void
  onJumpToSeq?: (seq: number) => void
  canRetryJob?: boolean
  extraFooter?: ReactNode
}

export function PostCard({
  post,
  paper,
  agentsById,
  knownPostsById,
  focal = false,
  focused = false,
  highlighted = false,
  showThreadLineUp = false,
  showThreadLineDown = false,
  onOpenThread,
  onReplyClick,
  onDeletePost,
  onCancelJob,
  onRetryJob,
  onJumpToSeq,
  canRetryJob = true,
  extraFooter,
}: PostCardProps) {
  const [activeCitation, setActiveCitation] = useState<{
    label: string
    ref_id: number | null
  } | null>(null)
  const [collectionOpen, setCollectionOpen] = useState(false)
  const [heartAnimating, setHeartAnimating] = useState(false)
  const [likePanel, setLikePanel] = useState<'note' | 'confirm-unlike' | null>(null)
  const noteTrigger = useRef<HTMLButtonElement>(null)
  const heartTrigger = useRef<HTMLButtonElement>(null)
  const likeMutation = useLikeMutation()

  const streamEntry = useStreamStore(s =>
    post.author_type === 'agent' ? s.streams[post.id] : undefined,
  )

  const isStreaming =
    post.author_type === 'agent' && (post.status === 'pending' || post.status === 'streaming')
  const isFailed = post.author_type === 'agent' && post.status === 'failed'
  const displayAgentText = isStreaming ? (streamEntry?.text ?? post.text) : post.text

  const fullAgent =
    post.author_type === 'agent' && post.agent ? agentsById?.get(post.agent.id) : undefined
  const modelBadge = post.meta.agent_model ?? (fullAgent && agentModelLabel(fullAgent))

  const pdfDropped = paper?.pdf_state === 'dropped'
  const sourcePage = post.source?.page ?? null
  const mediaRefs = post.author_type === 'paper' ? (post.meta.media_refs ?? []) : []

  const handleLike = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (post.status !== 'done' || likeMutation.isPending) return
    if (post.liked && post.like_note?.trim()) {
      setLikePanel('confirm-unlike')
      return
    }
    if (!post.liked) {
      setHeartAnimating(true)
    }
    likeMutation.mutate({ post, nextLiked: !post.liked })
  }

  const handleCardClick = () => {
    if (onOpenThread) onOpenThread(post)
  }

  const avatar = (() => {
    if (post.author_type === 'agent') {
      if (!post.agent) {
        return (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-sm font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            ?
          </div>
        )
      }
      return (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-100 text-lg dark:bg-violet-950">
          {post.agent.avatar || post.agent.display_name.slice(0, 1).toUpperCase()}
        </div>
      )
    }
    if (post.author_type === 'user') {
      return (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-500 text-sm font-bold text-white">
          나
        </div>
      )
    }
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-sm font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
        {paperInitial(paper?.title ?? 'P')}
      </div>
    )
  })()

  const authorHeader = (() => {
    if (post.author_type === 'agent') {
      if (!post.agent) {
        return (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="font-bold text-zinc-500 dark:text-zinc-400">삭제된 에이전트</span>
            <span className="text-xs text-zinc-400">· {formatRelativeTime(post.created_at)}</span>
          </div>
        )
      }
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-bold text-zinc-950 dark:text-zinc-50">
            {post.agent.display_name}
          </span>
          <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
            @{post.agent.handle}
          </span>
          {modelBadge && (
            <span className="rounded-full bg-violet-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-violet-700 dark:text-violet-300">
              {modelBadge}
            </span>
          )}
          <span className="text-xs text-zinc-400">· {formatRelativeTime(post.created_at)}</span>
        </div>
      )
    }
    if (post.author_type === 'user') {
      return (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-bold text-zinc-950 dark:text-zinc-50">나</span>
          <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
            메모
          </span>
          <span className="text-xs text-zinc-400">· {formatRelativeTime(post.created_at)}</span>
        </div>
      )
    }
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="font-bold text-zinc-950 dark:text-zinc-50">
          {paper ? shortTitle(paper.title, 34) : `논문 #${post.paper_id}`}
        </span>
        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">#{post.seq}</span>
        {post.section && (
          <span className="max-w-[180px] truncate rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
            {post.section.title}
          </span>
        )}
        {post.thread && post.thread.len > 1 && (
          <span className="font-mono text-[11px] text-zinc-400">
            {post.thread.pos}/{post.thread.len}
          </span>
        )}
        {post.meta.math_heavy && post.kind !== 'media' && (
          <span
            title="수식 표현이 포함된 게시물"
            className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
          >
            <Sigma className="h-3 w-3" />
            수식
          </span>
        )}
      </div>
    )
  })()

  const renderBody = () => {
    if (post.author_type === 'agent') {
      return (
        <div className="mt-1">
          {/* Tool progress / typing status line */}
          {isStreaming && streamEntry?.statusText && (
            <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-violet-500/10 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-500" />
              <span>{streamEntry.statusText}</span>
            </div>
          )}

          {displayAgentText ? (
            <div className="relative">
              <Suspense fallback={<p className="whitespace-pre-wrap">{displayAgentText}</p>}>
                <Markdown content={displayAgentText} paperId={post.paper_id} onJumpToSeq={onJumpToSeq}
                  allowedSeqs={post.meta.evidence_status === 'stale' ? [] : post.meta.evidence?.map(item => item.seq)} />
              </Suspense>
              {isStreaming && (
                <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-sky-500 align-middle" />
              )}
            </div>
          ) : isStreaming ? (
            !streamEntry?.statusText && (
              <div className="flex items-center gap-2 py-1 text-sm text-zinc-500 dark:text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
                <span>답글 입력 중…</span>
              </div>
            )
          ) : isFailed ? (
            <p className="text-sm text-rose-600 dark:text-rose-400">
              답글을 완성하지 못했습니다
              {post.meta.error_code ? ` (${post.meta.error_code})` : ''}.
            </p>
          ) : (
            <p className="text-sm text-zinc-400">(빈 답글)</p>
          )}

          {post.status === 'done' && <EvidenceNotice status={post.meta.evidence_status} issues={post.meta.evidence_issues} />}
          {post.kind === 'agent_thread' && post.meta.evidence?.map(item => (
            <Link key={item.seq} to={'/papers/' + post.paper_id + '?seq=' + item.seq} onClick={event => event.stopPropagation()}
              className="mr-2 text-xs font-medium text-sky-600 hover:underline">
              원문 #{item.seq}{item.page && ' · p.' + item.page}
            </Link>
          ))}

          {post.meta.truncated && (
            <span className="mt-1 inline-block rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
              최대 출력 길이에서 잘림
            </span>
          )}

          {(isStreaming || isFailed) && post.meta.job_id !== null && (
            <div className="mt-2 flex items-center gap-2" onClick={e => e.stopPropagation()}>
              {isStreaming && onCancelJob && (
                <button
                  type="button"
                  onClick={() => onCancelJob(post.meta.job_id!)}
                  className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  <Square className="h-3 w-3 fill-current" />
                  생성 취소
                </button>
              )}
              {isFailed && onRetryJob && canRetryJob && (
                <button
                  type="button"
                  onClick={() => onRetryJob(post.meta.job_id!)}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
                >
                  <RefreshCw className="h-3 w-3" />
                  다시 시도
                </button>
              )}
            </div>
          )}
        </div>
      )
    }

    // Round 2 Twitter-style media post (figure / table / equation)
    if (post.author_type === 'paper' && post.kind === 'media' && post.media) {
      return (
        <MediaPostCard
          post={post as Extract<Post, { author_type: 'paper' }> & { media: Media }}
          pdfDropped={pdfDropped}
          knownPostsById={knownPostsById}
          onJumpToSeq={onJumpToSeq}
        />
      )
    }

    const prefix = post.meta.cut_before ? '… ' : ''
    const suffix = post.meta.cut_after ? ' …' : ''
    const formatted = citationParts.map(({ text, citation }, index) => citation ? (
      <button key={index} type="button" className="rounded bg-sky-500/10 px-0.5 text-sky-700 dark:text-sky-400"
        onClick={e => { e.stopPropagation(); setActiveCitation(prev => prev?.label === citation.label ? null : citation) }}>
        {text}
      </button>
    ) : text)

    if (post.kind === 'heading') {
      return (
        <h3
          className={`mt-1 font-bold tracking-tight text-zinc-950 dark:text-white ${
            focal ? 'text-xl' : 'text-[17px]'
          }`}
        >
          {post.text}
        </h3>
      )
    }

    if (post.kind === 'figure' || post.kind === 'table') {
      const Icon = post.kind === 'table' ? Table2 : ImageIcon
      return (
        <div className="mt-1.5 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              <Icon className="h-3.5 w-3.5 text-sky-500" />
              {post.meta.figure_label ?? (post.kind === 'table' ? '표' : '그림')}
            </span>
            {sourcePage !== null && (
              <a
                href={pdfDropped ? undefined : pdfPageUrl(post.paper_id, sourcePage)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => {
                  e.stopPropagation()
                  if (pdfDropped) e.preventDefault()
                }}
                title={pdfDropped ? '원본 PDF가 삭제되었습니다' : `원본 PDF ${sourcePage}쪽 열기`}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  pdfDropped
                    ? 'cursor-not-allowed bg-zinc-200 text-zinc-400 dark:bg-zinc-800'
                    : 'bg-sky-500/10 text-sky-600 hover:bg-sky-500/20 dark:text-sky-400'
                }`}
              >
                원문 보기 (p.{sourcePage})
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <p className="text-[14px] leading-relaxed text-zinc-800 dark:text-zinc-200">
            {prefix}
            {formatted}
            {suffix}
          </p>
        </div>
      )
    }

    if (post.kind === 'equation') {
      return (
        <div className="mt-1.5 rounded-2xl border border-amber-200/70 bg-amber-50/40 p-3 dark:border-amber-900/40 dark:bg-amber-950/20">
          <div className="mb-1 flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              <Sigma className="h-3.5 w-3.5" />
              수식
            </span>
            {sourcePage !== null && !pdfDropped && (
              <a
                href={pdfPageUrl(post.paper_id, sourcePage)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
              >
                원문 p.{sourcePage}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <p className="font-mono text-[14px] leading-relaxed text-zinc-900 dark:text-zinc-100">
            {post.text}
          </p>
        </div>
      )
    }

    if (post.kind === 'code') {
      return (
        <div className="mt-1.5 rounded-2xl border border-zinc-200 bg-zinc-950 p-3 font-mono text-[13px] leading-relaxed text-zinc-100 dark:border-zinc-800">
          <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-400">
            <FileCode2 className="h-3.5 w-3.5" />
            코드 / 알고리즘
          </div>
          <div className="whitespace-pre-wrap">{post.text}</div>
        </div>
      )
    }

    return (
      <p
        className={`mt-1 whitespace-pre-wrap break-words text-zinc-900 dark:text-zinc-100 ${
          focal ? 'text-[17px] leading-7' : 'text-[15px] leading-[1.55]'
        } ${post.kind === 'list' ? 'pl-2 border-l-2 border-zinc-200 dark:border-zinc-800' : ''}`}
      >
        {prefix}
        {formatted}
        {suffix}
      </p>
    )
  }

  const proseCitations = post.kind === 'text' || post.kind === 'list' ? post.meta.citations : []
  const citationParts = splitCitationText(post.text, proseCitations)
  const inlineLabels = new Set(citationParts.map(part => part.citation?.label))
  const unmatchedCitations = post.meta.citations.filter(c => !inlineLabels.has(c.label))

  return (
    <article
      data-post-id={post.id}
      data-seq={post.seq ?? undefined}
      onClick={handleCardClick}
      className={`group relative border-b border-zinc-200/80 px-4 py-3 transition-colors dark:border-zinc-800/80 ${
        onOpenThread ? 'cursor-pointer hover:bg-zinc-50/80 dark:hover:bg-zinc-950/80' : ''
      } ${focused ? 'ring-2 ring-inset ring-sky-500/70 bg-sky-50/40 dark:bg-sky-950/20' : ''} ${
        highlighted ? 'animate-highlight-flash ring-2 ring-inset ring-sky-500' : ''
      }`}
    >
      <div className="flex gap-3">
        {/* Avatar + thread connector column */}
        <div className="flex flex-col items-center">
          {showThreadLineUp && (
            <div className="mb-1 h-2 w-0.5 bg-zinc-300 dark:bg-zinc-700" />
          )}
          {avatar}
          {showThreadLineDown && (
            <div className="mt-1 w-0.5 flex-1 bg-zinc-300 dark:bg-zinc-700" />
          )}
        </div>

        {/* Main content column */}
        <div className="min-w-0 flex-1">
          {authorHeader}
          {renderBody()}
          {post.author_type === 'paper' && post.kind === 'text' && post.meta.math_heavy && post.source?.bbox && !pdfDropped && (
            <FormulaSource paperId={post.paper_id} source={post.source} />
          )}

          {/* Embedded Quote-Tweet Media Cards for prose referencing figures/tables/equations */}
          {mediaRefs.length > 0 && (
            <div className="space-y-1.5">
              {mediaRefs.map(mediaPostId => (
                <QuotedMediaCard
                  key={mediaPostId}
                  mediaPostId={mediaPostId}
                  pdfDropped={pdfDropped}
                  knownPostsById={knownPostsById}
                  onJumpToSeq={onJumpToSeq}
                />
              ))}
            </div>
          )}

          {unmatchedCitations.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1" onClick={e => e.stopPropagation()}>
              {unmatchedCitations.map((cit, idx) => (
                <button
                  key={`${cit.label}-${idx}`}
                  type="button"
                  onClick={() =>
                    setActiveCitation(prev => (prev?.label === cit.label ? null : cit))
                  }
                  className="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
                >
                  [{cit.label}]
                </button>
              ))}
            </div>
          )}

          {post.meta.footnotes.length > 0 && (
            <details onClick={event => event.stopPropagation()} className="mt-2 space-y-1 border-l-2 border-zinc-200 pl-2 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
              <summary className="cursor-pointer font-medium">각주 {post.meta.footnotes.length}개</summary>
              {post.meta.footnotes.map((fn, idx) => (
                <p key={idx}>{fn}</p>
              ))}
            </details>
          )}

          {activeCitation && (
            <CitationPopover
              paperId={post.paper_id}
              label={activeCitation.label}
              refId={activeCitation.ref_id}
              onClose={() => setActiveCitation(null)}
            />
          )}

          {post.like_note && likePanel !== 'note' && (
            <p className="mt-1.5 whitespace-pre-wrap break-words rounded-lg bg-rose-50 px-2.5 py-1 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              메모: {post.like_note}
            </p>
          )}

          {/* Action bar */}
          <div
            className="mt-2.5 flex max-w-md flex-wrap items-center justify-between text-zinc-500 dark:text-zinc-400"
            onClick={e => e.stopPropagation()}
          >
            {/* Reply */}
            {onReplyClick ? (
              <button
                type="button"
                onClick={() => onReplyClick(post)}
                className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition-colors hover:bg-sky-500/10 hover:text-sky-500"
                title="답글 / @멘션 (R)"
              >
                <MessageCircle className="h-4 w-4" />
                {post.reply_count > 0 && <span className="tabular-nums">{post.reply_count}</span>}
              </button>
            ) : (
              <Link
                to={`/posts/${post.root_id ?? post.id}`}
                className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition-colors hover:bg-sky-500/10 hover:text-sky-500"
                title="스레드 열기"
              >
                <MessageCircle className="h-4 w-4" />
                {post.reply_count > 0 && <span className="tabular-nums">{post.reply_count}</span>}
              </Link>
            )}

            {/* Like */}
            <button
              type="button"
              ref={heartTrigger}
              data-post-action="like"
              disabled={post.status !== 'done' || likeMutation.isPending || likePanel === 'note'}
              onClick={handleLike}
              aria-pressed={post.liked}
              title="좋아요 (L)"
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition-colors disabled:opacity-40 ${
                post.liked
                  ? 'text-rose-500 hover:bg-rose-500/10'
                  : 'hover:bg-rose-500/10 hover:text-rose-500'
              }`}
            >
              <Heart
                  onAnimationEnd={() => setHeartAnimating(false)}
                className={`h-4 w-4 ${post.liked ? 'fill-rose-500 text-rose-500' : ''} ${
                  heartAnimating ? 'animate-heart-pop' : ''
                }`}
              />
              <span>{post.liked ? '좋아요' : ''}</span>
            </button>

            <button type="button" ref={noteTrigger} data-post-action="note"
              disabled={post.status !== 'done' || (likePanel === 'confirm-unlike' && likeMutation.isPending)}
              aria-expanded={likePanel === 'note'}
              onClick={() => setLikePanel('note')}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs hover:bg-sky-500/10 hover:text-sky-600 disabled:opacity-40"
              aria-label={post.like_note ? '메모 수정' : '메모 추가'} title="좋아요 메모 (M)">
              <NotebookPen className="h-4 w-4" />
              메모
            </button>

            {/* Save to collection */}
            <button
              type="button"
              onClick={() => setCollectionOpen(true)}
              title="컬렉션에 담기"
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs transition-colors hover:bg-sky-500/10 hover:text-sky-500"
            >
              <BookmarkPlus className="h-4 w-4" />
            </button>

            {/* Original PDF page link */}
            {sourcePage !== null ? (
              <a
                href={pdfDropped ? undefined : pdfPageUrl(post.paper_id, sourcePage)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => {
                  if (pdfDropped) e.preventDefault()
                }}
                title={pdfDropped ? '원본 PDF가 삭제되었습니다' : `원본 PDF ${sourcePage}쪽`}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs transition-colors ${
                  pdfDropped
                    ? 'cursor-not-allowed opacity-40'
                    : 'hover:bg-sky-500/10 hover:text-sky-500'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="font-mono text-[11px]">{post.source?.page_label && post.source.page_label !== String(sourcePage)
                  ? `인쇄 ${post.source.page_label} · PDF ${sourcePage}` : `p.${sourcePage}`}</span>
              </a>
            ) : (
              <span />
            )}

            {/* Delete user note / agent reply */}
            {post.author_type !== 'paper' && onDeletePost && (
              <button
                type="button"
                onClick={() => onDeletePost(post)}
                title="삭제"
                className="inline-flex items-center rounded-full px-2 py-1 text-xs transition-colors hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {likePanel === 'note' && (
            <LikeNoteEditor key={post.id} liked={post.liked} note={post.like_note} pending={likeMutation.isPending}
              onCancel={() => {
                setLikePanel(null)
                noteTrigger.current?.focus({ preventScroll: true })
              }}
              onSave={note => likeMutation.mutate({ post, nextLiked: true, note }, {
                onSuccess: () => setLikePanel(null),
              })}
            />
          )}
          {likePanel === 'confirm-unlike' && (
            <div role="group" aria-label="좋아요 취소 확인" onClick={event => event.stopPropagation()}
              className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-rose-50 px-2.5 py-2 text-xs text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              <span>좋아요를 취소하면 메모도 삭제됩니다.</span>
              <button type="button" disabled={likeMutation.isPending} onClick={() => {
                setLikePanel(null)
                heartTrigger.current?.focus({ preventScroll: true })
              }}>유지</button>
              <button type="button" className="font-bold" disabled={likeMutation.isPending}
                onClick={() => likeMutation.mutate({ post, nextLiked: false }, { onSuccess: () => setLikePanel(null) })}>
                좋아요와 메모 삭제
              </button>
            </div>
          )}

          {extraFooter}
        </div>
      </div>

      {collectionOpen && (
        <CollectionPicker
          itemType="post"
          itemId={post.id}
          onClose={() => setCollectionOpen(false)}
        />
      )}
    </article>
  )
}
