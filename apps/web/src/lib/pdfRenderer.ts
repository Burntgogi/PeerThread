import type { Media } from '@xpaper/shared'
import { MediaLruCache } from './mediaLru'
import {
  computeMediaCrop,
  defaultCropPaddingPt,
  validateMediaBbox,
  validateMediaPage,
  type MediaGeometryIssue,
} from './mediaMath'

export interface RenderedMediaImage {
  blob: Blob
  /** Physical canvas width in px */
  width: number
  /** Physical canvas height in px */
  height: number
  /** Scale-1 PDF crop width in pt */
  cropWidthPt: number
  /** Scale-1 PDF crop height in pt */
  cropHeightPt: number
  display: 'crop' | 'page'
}

export class PdfDroppedError extends Error {
  constructor(message = '원본 PDF가 삭제되었습니다.') {
    super(message)
    this.name = 'PdfDroppedError'
  }
}

export class MediaInvalidError extends Error {
  readonly reason: MediaGeometryIssue

  constructor(reason: MediaGeometryIssue, message?: string) {
    const defaultMessages: Record<MediaGeometryIssue, string> = {
      invalid_page: '원문 페이지 번호가 유효하지 않아 텍스트로 표시합니다.',
      missing_bbox: '영역 좌표가 없어 텍스트로 표시합니다.',
      invalid_bbox: '영역 좌표 형식이 올바르지 않아 텍스트로 표시합니다.',
      out_of_bounds_bbox: '영역 좌표가 페이지 범위를 벗어나 텍스트로 표시합니다.',
      degenerate_bbox: '영역 크기가 너무 작아 텍스트로 표시합니다.',
    }
    super(message ?? defaultMessages[reason])
    this.name = 'MediaInvalidError'
    this.reason = reason
  }
}

type PdfjsModule = typeof import('pdfjs-dist')
type PdfDocProxy = import('pdfjs-dist').PDFDocumentProxy
type PdfLoadingTask = import('pdfjs-dist').PDFDocumentLoadingTask

let pdfjsPromise: Promise<PdfjsModule> | null = null

async function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, workerUrl]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.default
      return pdfjs
    }).catch(err => {
      pdfjsPromise = null
      throw err
    })
  }
  return pdfjsPromise
}

interface OpenPdf {
  document: Promise<PdfDocProxy>
  loadingTask?: PdfLoadingTask
  users: number
}

const docCache = new Map<number, OpenPdf>()

function closePdf(paperId: number, entry: OpenPdf) {
  if (docCache.get(paperId) === entry) docCache.delete(paperId)
  void entry.loadingTask?.destroy().catch(() => {})
}

// Only idle documents may be evicted by capacity. A fifth concurrent paper
// can finish its render before the cache returns to four documents.
function trimDocuments() {
  for (const [id, entry] of docCache) {
    if (docCache.size <= 4) break
    if (!entry.users) closePdf(id, entry)
  }
}

function acquirePdf(paperId: number): OpenPdf {
  let entry = docCache.get(paperId)
  if (entry) {
    docCache.delete(paperId)
  } else {
    const opened: OpenPdf = {
      users: 0,
      document: loadPdfjs().then(pdfjs => {
        if (docCache.get(paperId) !== opened) throw new PdfDroppedError()
        opened.loadingTask = pdfjs.getDocument({
          url: `/api/papers/${paperId}/pdf`,
          withCredentials: false,
          disableAutoFetch: true,
          disableStream: false,
        })
        return opened.loadingTask.promise
      }).catch((err: unknown) => {
        if (docCache.get(paperId) === opened) closePdf(paperId, opened)
        if (err && typeof err === 'object' && 'status' in err && err.status === 409) {
          throw new PdfDroppedError()
        }
        throw err
      }),
    }
    entry = opened
  }
  docCache.set(paperId, entry)
  entry.users++
  trimDocuments()
  return entry
}

// Mounted images own their object URLs independently of cache eviction.
export const mediaImageLru = new MediaLruCache<RenderedMediaImage>(40)
const inFlightRenders = new Map<string, Promise<RenderedMediaImage>>()

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (!blob) {
          reject(new Error('캔버스를 이미지로 변환하지 못했습니다.'))
          return
        }
        resolve(blob)
      },
      'image/png',
    )
  })
}

export async function renderMediaImage(options: {
  paperId: number
  media: Media
  mode?: 'crop' | 'page'
  targetCssWidth?: number
  paddingPt?: number
  maxCanvasPx?: number
}): Promise<RenderedMediaImage> {
  const mode = options.mode ?? options.media.display

  // Fail fast before opening PDF if page number or crop bbox is obviously missing/invalid
  if (!validateMediaPage(options.media.page)) {
    throw new MediaInvalidError('invalid_page')
  }
  if (mode === 'crop' && (!options.media.bbox || options.media.bbox.length !== 4)) {
    throw new MediaInvalidError('missing_bbox')
  }

  const paddingPt =
    mode === 'crop' ? (options.paddingPt ?? defaultCropPaddingPt(options.media.type)) : 0
  const rawWidth = options.targetCssWidth ?? 540
  const bucketWidth = Math.max(120, Math.round(rawWidth / 60) * 60)
  // Minimum 2x oversampling keeps dense table numbers and small figure labels crisp on 1x displays
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const effectiveDpr = Math.max(2, Math.min(rawDpr, 2.5))
  const dprBucket = Math.round(effectiveDpr * 2) / 2
  const maxCanvasPx = options.maxCanvasPx ?? 3600
  const bbox = mode === 'crop' ? options.media.bbox?.join(',') : 'page'
  const key = `${options.paperId}:${options.media.page}:${bbox}:${bucketWidth}:${dprBucket}:${paddingPt}:${maxCanvasPx}`

  const cached = mediaImageLru.get(key)
  if (cached) return cached

  const existingRender = inFlightRenders.get(key)
  if (existingRender) return existingRender

  const entry = acquirePdf(options.paperId)
  const task = (async () => {
    const doc = await entry.document
    if (!validateMediaPage(options.media.page, doc.numPages)) {
      throw new MediaInvalidError('invalid_page')
    }
    const page = await doc.getPage(options.media.page)

    try {
      const baseViewport = page.getViewport({ scale: 1 })
      if (mode === 'crop') {
        const bboxCheck = validateMediaBbox(
          options.media.bbox,
          baseViewport.width,
          baseViewport.height,
        )
        if (!bboxCheck.valid) {
          throw new MediaInvalidError(bboxCheck.reason)
        }
      }

      const plan = computeMediaCrop({
        viewportWidth: baseViewport.width,
        viewportHeight: baseViewport.height,
        bbox: options.media.bbox,
        display: mode,
        targetCssWidth: bucketWidth,
        dpr: dprBucket,
        paddingPt,
        maxCanvasPx,
      })

      const renderViewport = page.getViewport({
        scale: plan.scale,
        offsetX: plan.offsetX,
        offsetY: plan.offsetY,
      })

      const canvas = document.createElement('canvas')
      canvas.width = plan.canvasWidth
      canvas.height = plan.canvasHeight

      try {
        const renderTask = page.render({
          canvas,
          viewport: renderViewport,
          background: 'rgb(255,255,255)',
        })
        await renderTask.promise
        const blob = await canvasToBlob(canvas)
        if (docCache.get(options.paperId) !== entry) throw new PdfDroppedError()
        const result: RenderedMediaImage = {
          blob,
          width: plan.canvasWidth,
          height: plan.canvasHeight,
          cropWidthPt: plan.cropWidth,
          cropHeightPt: plan.cropHeight,
          display: plan.effectiveDisplay,
        }
        mediaImageLru.set(key, result)
        return result
      } finally {
        canvas.width = 0
        canvas.height = 0
      }
    } finally {
      page.cleanup()
    }
  })()

  inFlightRenders.set(key, task)
  try {
    return await task
  } finally {
    entry.users--
    trimDocuments()
    if (inFlightRenders.get(key) === task) inFlightRenders.delete(key)
  }
}

export function evictPaperPdf(paperId: number): void {
  mediaImageLru.deleteByPrefix(`${paperId}:`)
  const entry = docCache.get(paperId)
  if (entry) closePdf(paperId, entry)
  for (const key of inFlightRenders.keys()) {
    if (key.startsWith(`${paperId}:`)) inFlightRenders.delete(key)
  }
}
