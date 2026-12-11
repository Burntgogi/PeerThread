export type MediaGeometryIssue =
  | 'invalid_page'
  | 'missing_bbox'
  | 'invalid_bbox'
  | 'out_of_bounds_bbox'
  | 'degenerate_bbox'

export interface CropPlanInput {
  /** Scale-1 PDF page viewport width in CSS px / PDF pt */
  viewportWidth: number
  /** Scale-1 PDF page viewport height in CSS px / PDF pt */
  viewportHeight: number
  /** [x0, y0, x1, y1] in scale-1 viewport coordinates (top-left origin), or null for full page */
  bbox: readonly [number, number, number, number] | null
  /** 'crop' crops to bbox (falls back to page if bbox is null/degenerate); 'page' renders whole page */
  display: 'crop' | 'page'
  /** Desired CSS display width of the rendered region (px) */
  targetCssWidth: number
  /** Device pixel ratio (e.g. window.devicePixelRatio) */
  dpr: number
  /** Optional padding in scale-1 pt added around crop bbox, clamped to page bounds */
  paddingPt?: number
  /** Clamp render scale bounds */
  minScale?: number
  maxScale?: number
  /** Hard cap on output canvas width or height in physical pixels */
  maxCanvasPx?: number
}

export interface CropPlan {
  /** Clamped source rectangle in scale-1 viewport coordinates */
  cropX: number
  cropY: number
  cropWidth: number
  cropHeight: number
  /** Scale passed to page.getViewport({ scale, offsetX, offsetY }) */
  scale: number
  /** Offsets passed to page.getViewport({ scale, offsetX, offsetY }) */
  offsetX: number
  offsetY: number
  /** Physical pixel dimensions of the output canvas */
  canvasWidth: number
  canvasHeight: number
  /** Effective display mode (may fall back to 'page' if bbox was invalid) */
  effectiveDisplay: 'crop' | 'page'
}

export type BboxValidationResult =
  | { valid: true; rect: [number, number, number, number] }
  | { valid: false; reason: Exclude<MediaGeometryIssue, 'invalid_page'> }

export interface MediaAspectProfile {
  aspectRatio: number
  isWideTable: boolean
  isTallMedia: boolean
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

/**
 * Validates that a 1-based PDF page number is an integer within bounds.
 */
export function validateMediaPage(page: unknown, numPages?: number): boolean {
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) {
    return false
  }
  if (numPages !== undefined) {
    if (!Number.isInteger(numPages) || numPages < 1) return false
    if (page > numPages) return false
  }
  return true
}

/**
 * Strictly validates a scale-1 crop bbox against PDF page viewport bounds.
 * Detects missing, non-finite, out-of-bounds, and degenerate (zero/tiny area) bboxes.
 */
export function validateMediaBbox(
  bbox: readonly [number, number, number, number] | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
): BboxValidationResult {
  if (!bbox || bbox.length !== 4) {
    return { valid: false, reason: 'missing_bbox' }
  }
  const [rawX0, rawY0, rawX1, rawY1] = bbox
  if (
    !Number.isFinite(rawX0) ||
    !Number.isFinite(rawY0) ||
    !Number.isFinite(rawX1) ||
    !Number.isFinite(rawY1) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return { valid: false, reason: 'invalid_bbox' }
  }

  const minX = Math.min(rawX0, rawX1)
  const maxX = Math.max(rawX0, rawX1)
  const minY = Math.min(rawY0, rawY1)
  const maxY = Math.max(rawY0, rawY1)

  if (maxX - minX < 2 || maxY - minY < 2) {
    return { valid: false, reason: 'degenerate_bbox' }
  }

  if (maxX <= 0 || minX >= viewportWidth || maxY <= 0 || minY >= viewportHeight) {
    return { valid: false, reason: 'out_of_bounds_bbox' }
  }

  const x0 = clamp(minX, 0, viewportWidth)
  const y0 = clamp(minY, 0, viewportHeight)
  const x1 = clamp(maxX, 0, viewportWidth)
  const y1 = clamp(maxY, 0, viewportHeight)

  if (x1 - x0 < 4 || y1 - y0 < 4) {
    return { valid: false, reason: 'degenerate_bbox' }
  }

  return { valid: true, rect: [x0, y0, x1, y1] }
}

/**
 * Default crop padding in PDF points per media type to prevent edge/superscript clipping.
 */
export function defaultCropPaddingPt(type: 'figure' | 'table' | 'equation'): number {
  if (type === 'equation') return 3
  return 6
}

/**
 * Classifies rendered media geometry for UI affordances (wide scrollable tables, tall figures).
 */
export function classifyMediaAspect(
  cropWidth: number,
  cropHeight: number,
  type: 'figure' | 'table' | 'equation',
  display: 'crop' | 'page',
): MediaAspectProfile {
  const safeW = Math.max(1, Number.isFinite(cropWidth) ? cropWidth : 1)
  const safeH = Math.max(1, Number.isFinite(cropHeight) ? cropHeight : 1)
  const aspectRatio = safeW / safeH
  const isWideTable =
    display === 'crop' && type === 'table' && (safeW >= 360 || (safeW >= 260 && aspectRatio >= 1.5))
  const isTallMedia = display === 'crop' && safeH / safeW >= 1.35
  return { aspectRatio, isWideTable, isTallMedia }
}

/**
 * Pure geometry math mapping a PDF scale-1 viewport + optional bbox to pdf.js
 * viewport render parameters (`scale`, `offsetX`, `offsetY`) and DPR-aware canvas dimensions.
 */
export function computeMediaCrop(input: CropPlanInput): CropPlan {
  const pageW = Math.max(1, Number.isFinite(input.viewportWidth) ? input.viewportWidth : 1)
  const pageH = Math.max(1, Number.isFinite(input.viewportHeight) ? input.viewportHeight : 1)
  const dpr = clamp(Number.isFinite(input.dpr) && input.dpr > 0 ? input.dpr : 1, 1, 3)
  const targetCssW = Math.max(64, Number.isFinite(input.targetCssWidth) ? input.targetCssWidth : 540)
  const padding = Math.max(0, Number.isFinite(input.paddingPt) ? (input.paddingPt ?? 0) : 0)
  const minScale = input.minScale ?? 0.5
  const maxScale = input.maxScale ?? 4
  const maxCanvasPx = Math.max(64, input.maxCanvasPx ?? 3600)

  let cropX = 0
  let cropY = 0
  let cropWidth = pageW
  let cropHeight = pageH
  let effectiveDisplay: 'crop' | 'page' = 'page'

  if (input.display === 'crop' && input.bbox) {
    const validated = validateMediaBbox(input.bbox, pageW, pageH)
    if (validated.valid) {
      const [baseX0, baseY0, baseX1, baseY1] = validated.rect
      const x0 = clamp(baseX0 - padding, 0, pageW)
      const y0 = clamp(baseY0 - padding, 0, pageH)
      const x1 = clamp(baseX1 + padding, 0, pageW)
      const y1 = clamp(baseY1 + padding, 0, pageH)

      if (x1 - x0 >= 4 && y1 - y0 >= 4) {
        cropX = x0
        cropY = y0
        cropWidth = x1 - x0
        cropHeight = y1 - y0
        effectiveDisplay = 'crop'
      }
    }
  }

  let scale = clamp((targetCssW * dpr) / cropWidth, minScale, maxScale)

  // Cap canvas dimensions to prevent GPU/RAM spikes on very tall or wide crops
  const maxDim = Math.max(cropWidth * scale, cropHeight * scale)
  if (maxDim > maxCanvasPx) {
    scale = maxCanvasPx / Math.max(cropWidth, cropHeight)
  }

  const canvasWidth = Math.max(1, Math.round(cropWidth * scale))
  const canvasHeight = Math.max(1, Math.round(cropHeight * scale))
  const offsetX = -cropX * scale
  const offsetY = -cropY * scale

  return {
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    scale,
    offsetX,
    offsetY,
    canvasWidth,
    canvasHeight,
    effectiveDisplay,
  }
}
