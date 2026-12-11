import { Modal } from '../common/Modal'
import { PdfImage } from './PdfImage'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueries } from '@tanstack/react-query'
import type { Media, Post } from '@xpaper/shared'
import {
  ArrowRight,
  ExternalLink,
  FileImage,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RotateCcw,
  Sigma,
  Table2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { api, pdfPageUrl } from '../../lib/api'
import { mediaTypeLabel } from '../../lib/format'
import { defaultCropPaddingPt, validateMediaPage } from '../../lib/mediaMath'
import {
  MediaInvalidError,
  PdfDroppedError,
  renderMediaImage,
  type RenderedMediaImage,
} from '../../lib/pdfRenderer'
import { queryKeys } from '../../lib/queryKeys'

interface MediaLightboxProps {
  post: Extract<Post, { author_type: 'paper' }> & { media: Media }
  pdfDropped: boolean
  initialTab?: 'image' | 'related'
  initialViewMode?: 'crop' | 'page'
  knownPostsById?: Map<number, Post>
  onClose: () => void
  onJumpToSeq?: (seq: number) => void
}

function MediaTypeIcon({
  type,
  className = 'h-3.5 w-3.5',
}: {
  type: Media['type']
  className?: string
}) {
  if (type === 'table') return <Table2 className={className} />
  if (type === 'equation') return <Sigma className={className} />
  return <ImageIcon className={className} />
}

export function MediaLightbox({
  post,
  pdfDropped,
  initialTab = 'image',
  initialViewMode,
  knownPostsById,
  onClose,
  onJumpToSeq,
}: MediaLightboxProps) {
  const navigate = useNavigate()
  const { media } = post
  const mentionedBy = post.meta.mentioned_by ?? []
  const pageLooksValid = validateMediaPage(media.page)

  const [tab, setTab] = useState<'image' | 'related'>(initialTab)
  const [viewMode, setViewMode] = useState<'crop' | 'page'>(initialViewMode ?? media.display)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const dragStartRef = useRef<{
    pointerId: number
    x: number
    y: number
    panX: number
    panY: number
  } | null>(null)

  const [rendered, setRendered] = useState<RenderedMediaImage | null>(null)
  const [loading, setLoading] = useState(!pdfDropped)
  const [droppedDetected, setDroppedDetected] = useState(pdfDropped)
  const [renderError, setRenderError] = useState<{
    message: string
    canFallbackPage: boolean
  } | null>(null)

  useEffect(() => {
    setDroppedDetected(pdfDropped)
  }, [pdfDropped])

  useEffect(() => {
    if (tab !== 'image' || droppedDetected) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setRenderError(null)
    void renderMediaImage({
      paperId: post.paper_id,
      media,
      mode: viewMode,
      targetCssWidth: viewMode === 'page' ? 1100 : 1080,
      paddingPt: viewMode === 'crop' ? defaultCropPaddingPt(media.type) : 0,
      maxCanvasPx: 4096,
    })
      .then(img => {
        if (!cancelled) {
          setRendered(img)
          setLoading(false)
        }
      })
      .catch(err => {
        if (cancelled) return
        if (err instanceof PdfDroppedError) {
          setDroppedDetected(true)
        } else if (err instanceof MediaInvalidError) {
          setRenderError({
            message: err.message,
            canFallbackPage: viewMode === 'crop' && err.reason !== 'invalid_page',
          })
        } else {
          setRenderError({
            message: err instanceof Error ? err.message : '이미지를 불러오지 못했습니다.',
            canFallbackPage: viewMode === 'crop' && pageLooksValid,
          })
        }
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [post.paper_id, media, viewMode, tab, droppedDetected, pageLooksValid])

  // Non-passive wheel listener to avoid browser passive-event console errors
  useEffect(() => {
    const el = stageRef.current
    if (!el || tab !== 'image' || droppedDetected) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.25 : -0.25
      setZoom(z => Math.max(0.5, Math.min(4, z + delta)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [tab, droppedDetected])

  useEffect(() => {
    if (zoom <= 1) setPan({ x: 0, y: 0 })
  }, [zoom])

  const relatedQueries = useQueries({
    queries: mentionedBy.map(refPostId => ({
      queryKey: queryKeys.post(refPostId),
      queryFn: async () => (await api.request('getPost', { params: { id: String(refPostId) } })).data,
      enabled: tab === 'related' && !knownPostsById?.has(refPostId),
      retry: false,
      staleTime: 60_000,
    })),
  })

  const resetView = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const handleJump = (seq: number) => {
    onClose()
    if (onJumpToSeq) {
      onJumpToSeq(seq)
    } else {
      navigate(`/papers/${post.paper_id}?seq=${seq}`)
    }
  }

  const canToggleCropPage = media.display === 'crop' && Boolean(media.bbox) && pageLooksValid

  return (
    <Modal
      onClose={onClose}
      onKeyDown={e => {
        if (tab !== 'image' || droppedDetected || e.ctrlKey || e.metaKey || e.altKey) return
        if (e.key === '+' || e.key === '=') setZoom(z => Math.min(4, z + 0.25))
        if (e.key === '-') setZoom(z => Math.max(0.5, z - 0.25))
        if (e.key === '0') resetView()
      }}
      label={media.label ?? mediaTypeLabel(media.type)}
      className="flex flex-col bg-black/90 text-white backdrop-blur-sm"
    >
      {/* Top toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-zinc-950/90 px-4 py-2.5"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2.5 py-0.5 text-xs font-semibold text-sky-300">
            <MediaTypeIcon type={media.type} />
            {mediaTypeLabel(media.type)}
          </span>
          {media.label && <span className="truncate text-sm font-bold">{media.label}</span>}
          {pageLooksValid && <span className="font-mono text-xs text-zinc-400">p.{media.page}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tabs: Image vs Related Prose */}
          <div className="inline-flex rounded-full border border-white/15 bg-white/5 p-0.5 text-xs">
            <button
              type="button"
              aria-pressed={tab === 'image'}
              onClick={() => setTab('image')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition-colors ${
                tab === 'image' ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <FileImage className="h-3.5 w-3.5" />
              이미지
            </button>
            <button
              type="button"
              aria-pressed={tab === 'related'}
              onClick={() => setTab('related')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition-colors ${
                tab === 'related' ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              관련 본문 ({mentionedBy.length})
            </button>
          </div>

          {tab === 'image' && !droppedDetected && (
            <>
              {canToggleCropPage && (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode(m => (m === 'crop' ? 'page' : 'crop'))
                    resetView()
                  }}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    viewMode === 'page'
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  {viewMode === 'page' ? '영역 크롭 보기' : '페이지 전체 보기'}
                </button>
              )}

              <div className="inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-white/5 px-1.5 py-0.5 text-xs">
                <button
                  type="button"
                  aria-label="축소"
                  onClick={() => setZoom(z => Math.max(0.5, z - 0.25))}
                  className="rounded-full p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[42px] text-center font-mono text-[11px]">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="확대"
                  onClick={() => setZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))}
                  className="rounded-full p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="배율 초기화"
                  onClick={resetView}
                  className="rounded-full p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>

              {pageLooksValid && (
                <a
                  href={pdfPageUrl(post.paper_id, media.page)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10"
                >
                  PDF p.{media.page}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="라이트박스 닫기"
            className="rounded-full p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      {tab === 'image' ? (
        <div
          ref={stageRef}
          className={`relative flex flex-1 touch-none items-center justify-center overflow-hidden p-4 ${
            zoom > 1 ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
          }`}
          onClick={e => e.stopPropagation()}
          onPointerDown={e => {
            if (droppedDetected || zoom <= 1) return
            e.currentTarget.setPointerCapture(e.pointerId)
            setDragging(true)
            dragStartRef.current = {
              pointerId: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              panX: pan.x,
              panY: pan.y,
            }
          }}
          onPointerMove={e => {
            if (!dragging || !dragStartRef.current || dragStartRef.current.pointerId !== e.pointerId)
              return
            setPan({
              x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
              y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
            })
          }}
          onPointerUp={e => {
            if (dragStartRef.current?.pointerId === e.pointerId) {
              setDragging(false)
              dragStartRef.current = null
            }
          }}
          onPointerCancel={() => {
            setDragging(false)
            dragStartRef.current = null
          }}
        >
          {droppedDetected ? (
            <div className="max-w-lg rounded-2xl border border-white/15 bg-zinc-900 p-6 text-left">
              <p className="text-sm font-bold text-amber-300">원본 PDF가 삭제되었습니다</p>
              {media.caption && <p className="mt-2 text-sm text-zinc-100">{media.caption}</p>}
              {media.alt_text && (
                <p className="mt-2 whitespace-pre-wrap rounded-xl bg-black/40 p-3 font-mono text-xs leading-relaxed text-zinc-300">
                  {media.alt_text}
                </p>
              )}
              <p className="mt-3 text-xs text-zinc-400">
                같은 PDF 파일을 다시 첨부(업로드)하면 그림·표·수식 이미지를 복구할 수 있습니다.
              </p>
              <Link
                to="/"
                onClick={onClose}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white hover:bg-sky-600"
              >
                <Upload className="h-3.5 w-3.5" />
                원본 다시 첨부하기
              </Link>
            </div>
          ) : loading ? (
            <div className="flex flex-col items-center gap-2 text-zinc-300">
              <Loader2 className="h-7 w-7 animate-spin text-sky-400" />
              <span className="text-xs">PDF p.{media.page} 렌더링 중…</span>
            </div>
          ) : renderError ? (
            <div className="max-w-lg rounded-2xl border border-amber-500/40 bg-zinc-900 p-5 text-left text-sm">
              <p className="font-bold text-amber-300">{renderError.message}</p>
              {media.caption && (
                <p className="mt-2 text-sm leading-relaxed text-zinc-100">{media.caption}</p>
              )}
              {media.alt_text && (
                <p className="mt-2 whitespace-pre-wrap rounded-xl bg-black/40 p-3 font-mono text-xs leading-relaxed text-zinc-300">
                  {media.alt_text}
                </p>
              )}
              {renderError.canFallbackPage && (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('page')
                    resetView()
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  페이지 전체 보기
                </button>
              )}
            </div>
          ) : rendered ? (
            <PdfImage
              blob={rendered.blob}
              alt={media.caption ?? media.alt_text ?? media.label ?? mediaTypeLabel(media.type)}
              draggable={false}
              onDoubleClick={() => {
                if (zoom > 1) {
                  resetView()
                } else {
                  setZoom(2)
                }
              }}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
              }}
              className="max-h-full max-w-full rounded-xl bg-white p-2 object-contain shadow-2xl transition-transform duration-75 select-none"
            />
          ) : null}
        </div>
      ) : (
        <div
          className="mx-auto flex w-full max-w-2xl flex-1 flex-col overflow-y-auto p-4"
          onClick={e => e.stopPropagation()}
        >
          <h3 className="mb-3 text-sm font-bold text-zinc-200">
            이 {mediaTypeLabel(media.type)}을(를) 언급한 본문 ({mentionedBy.length}건)
          </h3>
          {mentionedBy.length === 0 ? (
            <p className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center text-xs text-zinc-400">
              이 미디어를 직접 언급한 본문 게시물이 없습니다.
            </p>
          ) : (
            <div className="space-y-2.5">
              {mentionedBy.map((refPostId, idx) => {
                const known = knownPostsById?.get(refPostId)
                const q = relatedQueries[idx]
                const refPost = known ?? q?.data
                if (!known && q?.isLoading) {
                  return (
                    <div
                      key={refPostId}
                      className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs text-zinc-400"
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      게시물 불러오는 중…
                    </div>
                  )
                }
                if (!refPost) {
                  return (
                    <div
                      key={refPostId}
                      className="rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs text-zinc-400"
                    >
                      아직 열리지 않은 본문 게시물입니다. 타임라인에서 게시물을 더 열면 확인할 수 있습니다.
                    </div>
                  )
                }
                const seq = refPost.author_type === 'paper' ? refPost.seq : null
                return (
                  <button
                    key={refPostId}
                    type="button"
                    disabled={seq === null}
                    onClick={() => {
                      if (seq !== null) handleJump(seq)
                    }}
                    className="block w-full rounded-2xl border border-white/15 bg-zinc-900/90 p-3.5 text-left transition-colors hover:border-sky-400 hover:bg-zinc-900 disabled:opacity-60"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {seq !== null && (
                          <span className="font-mono font-bold text-sky-400">#{seq}</span>
                        )}
                        {refPost.section && (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-zinc-300">
                            {refPost.section.title}
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-sky-400">
                        위치로 이동 <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                    <p className="line-clamp-3 text-sm leading-relaxed text-zinc-100">
                      {refPost.text}
                    </p>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Footer caption + controls hint */}
      {tab === 'image' && !droppedDetected && !renderError && (
        <div
          className="border-t border-white/10 bg-zinc-950/90 px-5 py-2.5 text-xs text-zinc-300"
          onClick={e => e.stopPropagation()}
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
            {(media.caption || media.alt_text) ? (
              <p className="line-clamp-2 flex-1 leading-relaxed">{media.caption ?? media.alt_text}</p>
            ) : (
              <span />
            )}
            <span className="shrink-0 font-mono text-[10px] text-zinc-500">
              더블클릭 200% · 휠/+/- 확대 · 드래그 이동 · 0 초기화
            </span>
          </div>
        </div>
      )}
    </Modal>
  )
}
