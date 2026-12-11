import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { BBox, Block, ExtractedDoc, Line, Span } from '@xpaper/shredder'
import { sectionLine } from '@xpaper/shredder'
import { captionLine, pageGraphics, union, visualRegions } from './media.ts'

const pdfRoot = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
interface Positioned extends Span { baseline: number }
function lines(items: Positioned[], width: number): Line[] {
  const sorted = items.sort((a, b) => a.baseline - b.baseline || a.bbox[0] - b.bbox[0])
  const aligned = sorted.map((item, index) => {
    if (item.text.trim().length > 12) return item
    let best: { baseline: number; score: number } | undefined
    for (let i = Math.max(0, index - 48); i < Math.min(sorted.length, index + 49); i++) {
      const neighbor = sorted[i]
      const distance = Math.abs(item.baseline - neighbor.baseline)
      const gap = Math.max(item.bbox[0] - neighbor.bbox[2], neighbor.bbox[0] - item.bbox[2], 0)
      if (neighbor.size < item.size * 1.17 || distance > neighbor.size * 0.84 || gap > neighbor.size * 1.2 ||
        Math.abs(item.bbox[0] - neighbor.bbox[2]) > neighbor.size * 5 && gap === 0) continue
      const score = distance + gap * 2
      if (!best || score < best.score) best = { baseline: neighbor.baseline, score }
    }
    return best ? { ...item, baseline: best.baseline } : item
  }).sort((a, b) => a.baseline - b.baseline || a.bbox[0] - b.bbox[0])
  const rows: Positioned[][] = []
  for (const item of aligned) {
    const row = rows.at(-1)
    if (row && Math.abs(item.baseline - row[0].baseline) < Math.max(item.size, row[0].size) * 0.28) row.push(item)
    else rows.push([item])
  }
  const result: Line[] = []
  for (const row of rows) {
    const runs: Span[][] = []
    for (const span of row.sort((a, b) => a.bbox[0] - b.bbox[0])) {
      const run = runs.at(-1)
      const last = run?.at(-1)
      if (run && last && span.bbox[0] - last.bbox[2] <= Math.max(span.size * 1.4, width * 0.016)) run.push(span)
      else runs.push([span])
    }
    result.push(...runs.map(spans => ({ spans, bbox: union(spans.map(span => span.bbox)) })))
  }
  return result
}

const lineText = (line: Line) => line.spans.map(span => span.text).join(' ').trim()
const lineSize = (line: Line) => line.spans[0].size
const itemLine = /^(?:\[\d+\]\s*|\d+[.)]\s+|[•▪]\s*)/u

function paragraphs(ordered: Line[], page: number): Block[] {
  const result: Block[] = []
  // Line pitch varies by typesetting: Korean journals set body text at ~1.65 em, which the fixed 1.63 em limit
  // split into one block per line. Use the column's typical pitch, never tighter than the old limit.
  const pitches: number[] = []
  for (let index = 1; index < ordered.length; index++) {
    const size = lineSize(ordered[index])
    const delta = ordered[index].bbox[1] - ordered[index - 1].bbox[1]
    if (Math.abs(lineSize(ordered[index - 1]) - size) <= 0.85 && delta > size * 0.45 && delta < size * 2.2) pitches.push(delta / size)
  }
  const pitch = pitches.sort((a, b) => a - b)[Math.floor(pitches.length / 2)] ?? 1.2
  const maxPitch = Math.max(1.63, Math.min(2, pitch * 1.12))
  const right = ordered.reduce((max, line) => Math.max(max, line.bbox[2]), 0)
  for (const line of ordered) {
    const value = lineText(line)
    if (!value) continue
    const previous = result.at(-1)
    const last = previous?.lines.at(-1)
    const size = lineSize(line)
    const previousValue = last ? lineText(last) : ''
    const y = line.bbox[1] - (last?.bbox[1] ?? 0)
    const startsSection = sectionLine(value, line.spans.some(span => span.bold), true)
    const dx = last ? line.bbox[0] - last.bbox[0] : 0
    // A single full-width line followed by a line 0.5–4 em to its left (first-line indent) or right (hanging
    // indent of a reference or footnote) is the same paragraph.
    const indented = previous?.lines.length === 1 && last !== undefined && last.bbox[2] >= right - size * 1.5 &&
      Math.abs(dx) >= size * 0.5 && Math.abs(dx) <= size * 4
    if (previous && last && Math.abs(lineSize(last) - size) <= 0.85 && y > size * 0.45 && y < size * maxPitch &&
      (Math.abs(dx) < size * 0.75 || indented) &&
      !startsSection && !captionLine.test(value) && !itemLine.test(value) &&
      !sectionLine(previousValue, last.spans.some(span => span.bold), true)) {
      previous.lines.push(line)
      previous.bbox = union([previous.bbox, line.bbox])
    } else result.push({ page, kind: 'text', bbox: line.bbox, lines: [line] })
  }
  return result
}

export function pageBlocks(items: Positioned[], width: number, page: number): Block[] {
  const runs = lines(items, width)
  function findGutter(region: Line[]) {
    let best: { x: number; score: number } | undefined
    for (let f = 0.41; f <= 0.59; f += 0.01) {
      const x = width * f
      const left = region.filter(line => line.bbox[2] < x - 2 && line.bbox[2] - line.bbox[0] >= width * 0.18)
      const right = region.filter(line => line.bbox[0] > x + 2 && line.bbox[2] - line.bbox[0] >= width * 0.18)
      if (left.length < 3 || right.length < 3) continue
      const overlap = Math.min(left.at(-1)!.bbox[3], right.at(-1)!.bbox[3]) - Math.max(left[0].bbox[1], right[0].bbox[1])
      if (overlap < 18) continue
      const crossing = region.filter(line => line.bbox[0] < x - 5 && line.bbox[2] > x + 5).length
      const score = Math.min(left.length, right.length) - crossing * 1.5 - Math.abs(f - 0.5)
      if (score > 1 && (!best || score > best.score)) best = { x, score }
    }
    return best?.x
  }
  function columns(region: Line[]) {
    const gutter = findGutter(region)
    if (gutter === undefined) return paragraphs(region, page)
    const left: Line[] = []
    const right: Line[] = []
    for (const line of region) ((line.bbox[0] + line.bbox[2]) / 2 < gutter ? left : right).push(line)
    return [...paragraphs(left, page), ...paragraphs(right, page)]
  }
  const fullWidth = ({ bbox: [left, , right] }: Line) =>
    left < width * 0.42 && right > width * 0.58 && right - left > width * 0.5
  if (findGutter(runs.filter(run => !fullWidth(run))) === undefined) return paragraphs(runs, page)
  const result: Block[] = []
  let region: Line[] = []
  let wide: Line[] = []
  for (const run of runs) {
    if (fullWidth(run)) {
      if (region.length) result.push(...columns(region))
      region = []
      wide.push(run)
    } else {
      if (wide.length) result.push(...paragraphs(wide, page))
      wide = []
      region.push(run)
    }
  }
  return [...result, ...paragraphs(wide, page), ...columns(region)]
}

export class ExtractError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export async function extractPdf(path: string): Promise<ExtractedDoc> {
  const loading = getDocument({
    url: pathToFileURL(path), cMapUrl: join(pdfRoot, 'cmaps').replace(/\\/gu, '/') + '/', cMapPacked: true,
    standardFontDataUrl: join(pdfRoot, 'standard_fonts').replace(/\\/gu, '/') + '/',
    useSystemFonts: false, disableFontFace: true, stopAtErrors: true, fontExtraProperties: true,
  })
  try {
    const pdf = await loading.promise
    if (pdf.numPages > 500) throw new ExtractError('pdf_limits', 'PDF는 500쪽까지 분석할 수 있습니다.')
    const info = (await pdf.getMetadata().catch(() => ({ info: {} }))).info as Record<string, unknown>
    const labels = await pdf.getPageLabels().catch(() => null)
    const footers: (number | null)[] = []
    const document: ExtractedDoc = {
      pageCount: pdf.numPages, pages: [], blocks: [],
      info: { title: typeof info.Title === 'string' ? info.Title : undefined, author: typeof info.Author === 'string' ? info.Author : undefined },
    }
    let totalItems = 0
    let totalText = 0
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const explicitLabel = labels?.[number - 1]?.trim()
      document.pages.push({ width: viewport.width, height: viewport.height,
        label: explicitLabel && explicitLabel !== String(number) ? explicitLabel : undefined })
      const reader = page.streamTextContent().getReader()
      const spans: Positioned[] = []
      const graphics = await pageGraphics(page).catch(() => ({ images: [], paths: [] }))
      const fonts = new Map<string, string>()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          for (const item of value.items) {
            if (++totalItems > 300000) throw new ExtractError('pdf_limits', 'PDF 텍스트 항목이 분석 한도를 초과했습니다.')
            if (!('str' in item) || !item.str.trim()) continue
            totalText += item.str.length
            if (totalText > 3_000_000) throw new ExtractError('pdf_limits', 'PDF 텍스트 길이가 분석 한도를 초과했습니다.')
            const matrix = Util.transform(viewport.transform, item.transform)
            const [a, b, c, d, x, y] = matrix
            const size = Math.hypot(c, d) || item.height || 1
            const direction = Math.hypot(a, b) || 1
            if (direction < 0.1) continue
            const ux = a / direction
            const uy = b / direction
            const vx = c / size
            const vy = d / size
            const ascent = value.styles[item.fontName]?.ascent ?? 0.8
            const endX = x + ux * item.width
            const endY = y + uy * item.width
            const xPoints = [x + vx * size * ascent, x - vx * size * (1 - ascent), endX + vx * size * ascent, endX - vx * size * (1 - ascent)]
            const yPoints = [y + vy * size * ascent, y - vy * size * (1 - ascent), endY + vy * size * ascent, endY - vy * size * (1 - ascent)]
            if (!fonts.has(item.fontName)) {
              const font = page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : undefined
              fonts.set(item.fontName, font?.name ?? '')
            }
            const family = fonts.get(item.fontName) || value.styles[item.fontName]?.fontFamily || ''
            const bbox: BBox = [Math.min(...xPoints), Math.min(...yPoints), Math.max(...xPoints), Math.max(...yPoints)]
            if (Math.abs(uy) > 0.5 && (bbox[2] < viewport.width * 0.1 || /^arXiv:/i.test(item.str))) continue
            spans.push({
              text: item.str, bbox, size, baseline: y, fontName: family || null,
              bold: /bold|black|semibold|[-,]bd(?:$|[-,])/i.test(family), italic: /italic|oblique/i.test(family),
              mono: /mono|courier|typewriter/i.test(family), math: /math|cmmi|cmsy|cmex|msam|msbm|symbol/i.test(family),
            })
          }
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
      // Look for a standalone folio at the bottom baseline. Consecutive pages
      // must corroborate it before it can override a default PDF page label.
      const lowest = spans.reduce((y, span) => Math.max(y, span.baseline), 0)
      const numbers = spans.filter(span => span.baseline >= viewport.height * 0.91 &&
        Math.abs(span.baseline - lowest) < 2 && /^\d{1,5}$/u.test(span.text.trim()))
      footers.push(numbers.length === 1 ? Number(numbers[0].text.trim()) : null)
      const blocks = pageBlocks(spans, viewport.width, number)
      document.blocks.push(...visualRegions(blocks, viewport.width, viewport.height, graphics, number))
      page.cleanup()
    }
    for (let start = 0; start < footers.length;) {
      const first = footers[start]
      let end = start + 1
      while (first !== null && end < footers.length && footers[end] === first + end - start) end++
      if (first !== null && end - start >= 3) {
        for (let i = start; i < end; i++) {
          const page = document.pages[i]
          if (!page.label || page.label === String(i + 1)) page.label = String(footers[i])
        }
      }
      start = end
    }
    return document
  } catch (error) {
    if (error instanceof ExtractError) throw error
    if (error instanceof Error && error.name === 'PasswordException') throw new ExtractError('pdf_encrypted', '암호가 설정된 PDF는 분석할 수 없습니다.')
    throw new ExtractError('invalid_pdf', 'PDF 내용을 읽을 수 없습니다.')
  } finally {
    await loading.destroy()
  }
}
