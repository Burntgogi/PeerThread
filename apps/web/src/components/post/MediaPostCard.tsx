import { PdfImage } from './PdfImage'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Media, Post } from '@xpaper/shared'
import {
  AlertCircle,
  ChevronsDown,
  ChevronsUp,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MoveHorizontal,
  Sigma,
  Table2,
  Upload,
} from 'lucide-react'
import { mediaTypeLabel } from '../../lib/format'
import {
  classifyMediaAspect,
  defaultCropPaddingPt,
  validateMediaPage,
} from '../../lib/mediaMath'
import {
  MediaInvalidError,
  PdfDroppedError,
  renderMediaImage,
  type RenderedMediaImage,
} from '../../lib/pdfRenderer'
import { MediaLightbox } from './MediaLightbox'

interface MediaPostCardProps {
  post: Extract<Post, { author_type: 'paper' }> & { media: Media }
  pdfDropped: boolean
  knownPostsById?: Map<number, Post>
  onJumpToSeq?: (seq: number) => void
}

function TypeIcon({ type }: { type: Media['type'] }) {
  if (type === 'table') return <Table2 className="h-3.5 w-3.5" />
  if (type === 'equation') return <Sigma className="h-3.5 w-3.5" />
  return <ImageIcon className="h-3.5 w-3.5" />
}

export function MediaPostCard({
  post,
  pdfDropped,
  knownPostsById,
  onJumpToSeq,
}: MediaPostCardProps) {
  const { media } = post
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [inView, setInView] = useState(false)
  const [image, setImage] = useState<RenderedMediaImage | null>(null)
  const [loading, setLoading] = useState(false)
  const [droppedDetected, setDroppedDetected] = useState(pdfDropped)
  const [invalidInfo, setInvalidInfo] = useState<{ message: string; pageValid: boolean } | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [wideExpanded, setWideExpanded] = useState(false)
  const [tallExpanded, setTallExpanded] = useState(false)
  const [lightboxState, setLightboxState] = useState<{
    tab: 'image' | 'related'
    viewMode?: 'crop' | 'page'
  } | null>(null)

  const mentionedBy = post.meta.mentioned_by ?? []
  const pageLooksValid = validateMediaPage(media.page)

  useEffect(() => {
    setDroppedDetected(pdfDropped)
  }, [pdfDropped])

  useEffect(() => {
    const el = containerRef.current
    if (!el || inView) return
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [inView])

  useEffect(() => {
    if (!inView || droppedDetected) return
    let cancelled = false
    setImage(null)
    setInvalidInfo(null)
    setErrorMsg(null)

    if (!validateMediaPage(media.page)) {
      setLoading(false)
      setInvalidInfo({
        message: '원문 페이지 번호가 유효하지 않아 텍스트로 표시합니다.',
        pageValid: false,
      })
      return
    }

    if (media.display === 'crop' && (!media.bbox || media.bbox.length !== 4)) {
      setLoading(false)
      setInvalidInfo({
        message: '영역 좌표가 없어 텍스트로 표시합니다.',
        pageValid: true,
      })
      return
    }

    setLoading(true)
    const width = containerRef.current?.clientWidth || 520

    void renderMediaImage({
      paperId: post.paper_id,
      media,
      mode: media.display,
      targetCssWidth: Math.max(320, Math.min(width, 620)),
      paddingPt: media.display === 'crop' ? defaultCropPaddingPt(media.type) : 0,
    })
      .then(result => {
        if (!cancelled) {
          setImage(result)
          setLoading(false)
        }
      })
      .catch(err => {
        if (cancelled) return
        if (err instanceof PdfDroppedError) {
          setDroppedDetected(true)
        } else if (err instanceof MediaInvalidError) {
          setInvalidInfo({
            message: err.message,
            pageValid: err.reason !== 'invalid_page',
          })
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'PDF 렌더링 실패')
        }
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [inView, droppedDetected, post.paper_id, media])

  const aspectProfile = image
    ? classifyMediaAspect(image.cropWidthPt, image.cropHeightPt, media.type, image.display)
    : null
  const isWideTable = Boolean(aspectProfile?.isWideTable)
  const isTallMedia = Boolean(aspectProfile?.isTallMedia)
  const wideTargetPx = image ? Math.max(660, Math.round(image.cropWidthPt * 1.45)) : 680
  const displayLabel = media.label ?? (media.type === 'table' ? '제목 없음' : null)

  const renderFallbackTextCard = (notice: string, opts: { showReupload?: boolean; showPageView?: boolean }) => (
    <div className="rounded-2xl border border-amber-200/90 bg-amber-50/50 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
            <TypeIcon type={media.type} />
            {mediaTypeLabel(media.type)}
          </span>
          {displayLabel && (
            <span className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-100">
              {displayLabel}
            </span>
          )}
          {pageLooksValid && (
            <span className="font-mono text-[11px] text-zinc-500">p.{media.page}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {opts.showPageView && (
            <button
              type="button"
              onClick={() => setLightboxState({ tab: 'image', viewMode: 'page' })}
              className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-500/25 dark:text-sky-300"
            >
              <Maximize2 className="h-3 w-3" />
              페이지 전체 보기
            </button>
          )}
          {opts.showReupload && (
            <Link
              to="/"
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
            >
              <Upload className="h-3 w-3" />
              원본 다시 첨부
            </Link>
          )}
        </div>
      </div>

      {media.caption && (
        <p className="mt-2 text-[13px] leading-relaxed text-zinc-800 dark:text-zinc-200">
          {media.caption}
        </p>
      )}
      {media.alt_text && (
        <p className="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-white/80 p-2.5 font-mono text-xs leading-relaxed text-zinc-600 dark:bg-black/40 dark:text-zinc-400">
          {media.alt_text}
        </p>
      )}
      <p className="mt-2 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        <span>{notice}</span>
      </p>

      {mentionedBy.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setLightboxState({ tab: 'related' })}
            className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
          >
            <FileText className="h-3 w-3" />
            관련 본문 {mentionedBy.length}
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div ref={containerRef} className="mt-2" onClick={e => e.stopPropagation()}>
      {droppedDetected ? (
        renderFallbackTextCard(
          '원본 PDF가 삭제되어 텍스트로 표시됩니다. 같은 PDF를 다시 업로드하면 이미지가 복원됩니다.',
          { showReupload: true },
        )
      ) : invalidInfo ? (
        renderFallbackTextCard(invalidInfo.message, { showPageView: invalidInfo.pageValid })
      ) : errorMsg ? (
        renderFallbackTextCard(`이미지 렌더링 오류(${errorMsg})로 텍스트로 표시합니다.`, {
          showPageView: pageLooksValid,
        })
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/70">
          {/* Header badge strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-zinc-200/80 px-2.5 py-1.5 text-xs dark:border-zinc-800/80">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  media.type === 'equation'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : media.type === 'table'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}
              >
                <TypeIcon type={media.type} />
                {mediaTypeLabel(media.type)}
              </span>
              {displayLabel && (
                <span className="truncate font-bold text-zinc-900 dark:text-zinc-100">
                  {displayLabel}
                </span>
              )}
              {(media.display === 'page' || image?.display === 'page') && (
                <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  페이지 전체
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isWideTable && image && (
                <button
                  type="button"
                  onClick={() => setWideExpanded(v => !v)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    wideExpanded
                      ? 'bg-emerald-600 text-white'
                      : 'border border-zinc-300 bg-white text-zinc-700 hover:border-emerald-500 hover:text-emerald-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
                  }`}
                  title="넓은 표를 가로 스크롤로 확대해 보기"
                >
                  <MoveHorizontal className="h-3 w-3" />
                  {wideExpanded ? '화면 맞춤' : '가로 확대'}
                </button>
              )}
              {isTallMedia && image && (
                <button
                  type="button"
                  onClick={() => setTallExpanded(v => !v)}
                  className="inline-flex items-center gap-0.5 rounded-full border border-zinc-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-zinc-700 hover:border-sky-500 hover:text-sky-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                >
                  {tallExpanded ? (
                    <>
                      <ChevronsUp className="h-3 w-3" />
                      접기
                    </>
                  ) : (
                    <>
                      <ChevronsDown className="h-3 w-3" />
                      전체 높이
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxState({ tab: 'image', viewMode: media.display })}
                className="inline-flex items-center gap-0.5 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-zinc-600 hover:border-sky-500 hover:text-sky-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
                title="라이트박스에서 확대 보기"
              >
                <Maximize2 className="h-2.5 w-2.5" />
                확대
              </button>
              <span className="font-mono text-[11px] text-zinc-500">p.{media.page}</span>
            </div>
          </div>

          {/* Media canvas viewport */}
          <div className="bg-zinc-100/80 p-2 dark:bg-zinc-950/70">
            {image ? (
              wideExpanded ? (
                <div>
                  <div className="overflow-x-auto rounded-xl bg-white p-2 ring-1 ring-zinc-200/80 dark:ring-zinc-700/70">
                    <button
                      type="button"
                      className="block cursor-zoom-in"
                      style={{ width: wideTargetPx }}
                      onClick={() => setLightboxState({ tab: 'image', viewMode: media.display })}
                    >
                      <PdfImage
                        blob={image.blob}
                        alt={media.caption ?? media.alt_text ?? media.label ?? mediaTypeLabel(media.type)}
                        className="block h-auto w-full"
                      />
                    </button>
                  </div>
                  <p className="mt-1.5 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                    좌우로 스크롤해 표를 확인하세요 · 클릭하면 전체 화면 확대
                  </p>
                </div>
              ) : isTallMedia ? (
                <div className="relative">
                  <div
                    className={`rounded-xl bg-white p-2 ring-1 ring-zinc-200/80 dark:ring-zinc-700/70 ${
                      tallExpanded ? '' : 'max-h-[540px] overflow-y-auto'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxState({ tab: 'image', viewMode: media.display })}
                      className="block w-full cursor-zoom-in text-left focus-visible:outline-2 focus-visible:outline-sky-500"
                    >
                      <PdfImage
                        blob={image.blob}
                        alt={media.caption ?? media.alt_text ?? media.label ?? mediaTypeLabel(media.type)}
                        className="mx-auto block h-auto w-full object-contain"
                      />
                    </button>
                  </div>
                  {!tallExpanded && (
                    <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span>세로로 긴 그림 · 스크롤하거나 전체 높이로 펼칠 수 있습니다</span>
                      <button
                        type="button"
                        onClick={() => setTallExpanded(true)}
                        className="shrink-0 font-semibold text-sky-600 hover:underline dark:text-sky-400"
                      >
                        전체 펼치기
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setLightboxState({ tab: 'image', viewMode: media.display })}
                  className="group/media relative block w-full cursor-zoom-in rounded-xl bg-white p-2 text-left ring-1 ring-zinc-200/80 focus-visible:outline-2 focus-visible:outline-sky-500 dark:ring-zinc-700/70"
                >
                  <div className="flex items-center justify-center">
                    <PdfImage
                      blob={image.blob}
                      alt={media.caption ?? media.alt_text ?? media.label ?? mediaTypeLabel(media.type)}
                      className={`block h-auto max-w-full object-contain ${
                        image.display === 'page' ? 'max-h-[540px]' : ''
                      }`}
                    />
                  </div>
                  <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-white opacity-0 transition-opacity group-hover/media:opacity-100">
                    <Maximize2 className="h-3 w-3" />
                    확대
                  </span>
                </button>
              )
            ) : (
              <div className="flex min-h-[140px] items-center justify-center gap-2 rounded-xl bg-zinc-100/80 text-xs text-zinc-500 dark:bg-zinc-900/70 dark:text-zinc-400">
                {loading && <Loader2 className="h-4 w-4 animate-spin text-sky-500" />}
                <span>
                  {loading ? `p.${media.page} 렌더링 중…` : '화면에 들어오면 이미지를 불러옵니다'}
                </span>
              </div>
            )}
          </div>

          {/* Caption & reverse references */}
          {(media.caption || mentionedBy.length > 0) && (
            <div className="border-t border-zinc-200/80 px-3 py-2.5 dark:border-zinc-800/80">
              {media.caption && image?.display === 'crop' && !errorMsg ? (
                <details onClick={event => event.stopPropagation()} className="text-[13px] text-zinc-600 dark:text-zinc-300">
                  <summary className="cursor-pointer">캡션 텍스트 보기</summary>
                  <p className="mt-1 leading-relaxed">{media.caption}</p>
                </details>
              ) : media.caption && (
                <p className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {media.caption}
                </p>
              )}
              {mentionedBy.length > 0 && (
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLightboxState({ tab: 'related' })}
                    className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
                  >
                    <FileText className="h-3 w-3" />
                    관련 본문 {mentionedBy.length}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {lightboxState && (
        <MediaLightbox
          post={post}
          pdfDropped={droppedDetected}
          initialTab={lightboxState.tab}
          initialViewMode={lightboxState.viewMode}
          knownPostsById={knownPostsById}
          onClose={() => setLightboxState(null)}
          onJumpToSeq={onJumpToSeq}
        />
      )}
    </div>
  )
}
