import { PdfImage } from './PdfImage'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Media, Post } from '@xpaper/shared'
import { Image as ImageIcon, Loader2, Sigma, Table2 } from 'lucide-react'
import { api } from '../../lib/api'
import { mediaTypeLabel } from '../../lib/format'
import { defaultCropPaddingPt, validateMediaPage } from '../../lib/mediaMath'
import {
  MediaInvalidError,
  PdfDroppedError,
  renderMediaImage,
  type RenderedMediaImage,
} from '../../lib/pdfRenderer'
import { queryKeys } from '../../lib/queryKeys'
import { MediaLightbox } from './MediaLightbox'

interface QuotedMediaCardProps {
  mediaPostId: number
  pdfDropped: boolean
  knownPostsById?: Map<number, Post>
  onJumpToSeq?: (seq: number) => void
}

function SmallTypeIcon({ type }: { type: Media['type'] }) {
  if (type === 'table') return <Table2 className="h-3 w-3" />
  if (type === 'equation') return <Sigma className="h-3 w-3" />
  return <ImageIcon className="h-3 w-3" />
}

export function QuotedMediaCard({
  mediaPostId,
  pdfDropped,
  knownPostsById,
  onJumpToSeq,
}: QuotedMediaCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [inView, setInView] = useState(false)
  const known = knownPostsById?.get(mediaPostId)
  const { data: fetchedPost, isError } = useQuery({
    queryKey: queryKeys.post(mediaPostId),
    queryFn: async () => (await api.request('getPost', { params: { id: String(mediaPostId) } })).data,
    enabled: inView && !known,
    retry: false,
    staleTime: 60_000,
  })

  const resolvedPost = known ?? fetchedPost
  const [thumb, setThumb] = useState<RenderedMediaImage | null>(null)
  const [loading, setLoading] = useState(false)
  const [droppedDetected, setDroppedDetected] = useState(pdfDropped)
  const [invalidDetected, setInvalidDetected] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)

  useEffect(() => {
    setDroppedDetected(pdfDropped)
  }, [pdfDropped])

  useEffect(() => {
    const el = cardRef.current
    if (!el || inView) return
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const obs = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setInView(true)
          obs.disconnect()
        }
      },
      { rootMargin: '160px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [inView])

  const mediaPost =
    resolvedPost && resolvedPost.author_type === 'paper' && resolvedPost.kind === 'media' && resolvedPost.media
      ? (resolvedPost as Extract<Post, { author_type: 'paper' }> & { media: Media })
      : null

  useEffect(() => {
    if (!inView || !mediaPost || droppedDetected) return
    if (!validateMediaPage(mediaPost.media.page)) {
      setInvalidDetected(true)
      setLoading(false)
      return
    }
    let cancelled = false
    setInvalidDetected(false)
    setLoading(true)
    void renderMediaImage({
      paperId: mediaPost.paper_id,
      media: mediaPost.media,
      mode: mediaPost.media.display,
      targetCssWidth: 220,
      paddingPt: mediaPost.media.display === 'crop' ? defaultCropPaddingPt(mediaPost.media.type) : 0,
    })
      .then(res => {
        if (!cancelled) {
          setThumb(res)
          setLoading(false)
        }
      })
      .catch(err => {
        if (cancelled) return
        if (err instanceof PdfDroppedError) setDroppedDetected(true)
        else if (err instanceof MediaInvalidError) setInvalidDetected(true)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [inView, mediaPost, droppedDetected])

  if (!mediaPost) {
    return (
      <div ref={cardRef} className="mt-2 text-xs text-zinc-500">
        {isError ? '현재 열람할 수 없는 미디어 참조입니다.' : '관련 미디어'}
      </div>
    )
  }

  const { media } = mediaPost

  return (
    <div ref={cardRef} onClick={e => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setLightboxOpen(true)}
        className="mt-2 flex w-full items-center gap-2.5 overflow-hidden rounded-2xl border border-zinc-200/90 bg-zinc-50/70 p-2 text-left transition-colors hover:border-sky-400 hover:bg-zinc-100/70 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:border-sky-500/60 dark:hover:bg-zinc-900"
      >
        <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200/80 bg-white text-zinc-500 dark:border-zinc-700/80">
          {droppedDetected ? (
            <span className="px-1 text-center text-[10px] font-medium text-amber-600">
              원본 삭제됨
            </span>
          ) : thumb ? (
            <PdfImage
              blob={thumb.blob}
              alt={media.label ?? mediaTypeLabel(media.type)}
              className="h-full w-full object-contain p-1"
            />
          ) : loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
          ) : invalidDetected ? (
            <span className="px-1 text-center text-[10px] font-medium text-zinc-500">
              텍스트 카드
            </span>
          ) : (
            <SmallTypeIcon type={media.type} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-500/10 px-1.5 py-0.5 font-semibold text-sky-600 dark:text-sky-400">
              <SmallTypeIcon type={media.type} />
              {mediaTypeLabel(media.type)}
            </span>
            {media.label && (
              <span className="truncate font-bold text-zinc-900 dark:text-zinc-100">
                {media.label}
              </span>
            )}
            {validateMediaPage(media.page) && (
              <span className="font-mono text-zinc-400">p.{media.page}</span>
            )}
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-snug text-zinc-600 dark:text-zinc-400">
            {media.caption ?? media.alt_text ?? `${media.label ?? mediaTypeLabel(media.type)} 보기`}
          </p>
        </div>
      </button>

      {lightboxOpen && (
        <MediaLightbox
          post={mediaPost}
          pdfDropped={droppedDetected}
          knownPostsById={knownPostsById}
          onClose={() => setLightboxOpen(false)}
          onJumpToSeq={onJumpToSeq}
        />
      )}
    </div>
  )
}
