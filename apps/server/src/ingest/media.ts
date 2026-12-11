import { OPS, Util, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Media } from '@xpaper/shared'
import type { BBox, Block } from '@xpaper/shredder'

export const union = (boxes: BBox[]): BBox => {
  const result = [...boxes[0]] as BBox
  for (const [x0, y0, x1, y1] of boxes.slice(1)) {
    result[0] = Math.min(result[0], x0)
    result[1] = Math.min(result[1], y0)
    result[2] = Math.max(result[2], x1)
    result[3] = Math.max(result[3], y1)
  }
  return result
}

type Graphics = { images: BBox[]; paths: BBox[] }
const w = ([x0, , x1]: BBox) => x1 - x0
const h = ([, y0, , y1]: BBox) => y1 - y0
const cx = ([x0, , x1]: BBox) => (x0 + x1) / 2
const cy = ([, y0, , y1]: BBox) => (y0 + y1) / 2
const overlap = (a: BBox, b: BBox) => Math.min(a[2], b[2]) - Math.max(a[0], b[0])
const contains = (outer: BBox, inner: BBox, margin = 2) =>
  cx(inner) >= outer[0] - margin && cx(inner) <= outer[2] + margin &&
  cy(inner) >= outer[1] - margin && cy(inner) <= outer[3] + margin
const plain = (block: Block) => block.lines.map(line => line.spans.map(span => span.text).join(' '))
  .join(' ').replace(/[\u0000-\u0008\u000e-\u001f]/gu, '').replace(/\s+/gu, ' ').trim()
export const captionLine = /^(fig(?:ure)?\.?|table|그림|표)\s*(\d+[a-z]?)\s*[.:](?!\d)/iu

const bareCaption = /^(fig(?:ure)?\.?|table|그림|표)\s*(\d+[a-z]?)\s+(?=\p{Lu}|\p{Script=Hangul})/iu
function matchCaption(text: string, block: Block) {
  const first = block.lines[0]?.spans[0]
  return text.match(captionLine) ?? (first?.bold ? text.match(bareCaption) : null)
}

export async function pageGraphics(page: PDFPageProxy): Promise<Graphics> {
  const viewport = page.getViewport({ scale: 1 })
  const list = await page.getOperatorList()
  const result: Graphics = { images: [], paths: [] }
  let matrix = viewport.transform
  const saved: number[][] = []
  let formDepth = 0
  const add = (target: BBox[], bounds: ArrayLike<number>) => {
    if (target.length >= 12_000 || bounds.length !== 4) return
    const [x0, y0, x1, y1] = Array.from(bounds)
    const [a, b, c, d, e, f] = matrix
    const xs = [a * x0 + c * y0 + e, a * x0 + c * y1 + e, a * x1 + c * y0 + e, a * x1 + c * y1 + e]
    const ys = [b * x0 + d * y0 + f, b * x0 + d * y1 + f, b * x1 + d * y0 + f, b * x1 + d * y1 + f]
    const box: BBox = [
      Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)),
      Math.min(viewport.width, Math.max(...xs)), Math.min(viewport.height, Math.max(...ys)),
    ]
    if (box.every(Number.isFinite) && w(box) >= 0 && h(box) >= 0) target.push(box)
  }
  for (const [index, op] of list.fnArray.entries()) {
    const args = list.argsArray[index]
    if (op === OPS.save) saved.push(matrix)
    else if (op === OPS.restore) matrix = saved.pop() ?? viewport.transform
    else if (op === OPS.transform) matrix = Util.transform(matrix, args)
    else if (op === OPS.paintFormXObjectBegin) {
      saved.push(matrix)
      if (args[0]) matrix = Util.transform(matrix, args[0])
      if (args[1] && formDepth === 0) add(result.images, args[1])
      formDepth++
    } else if (op === OPS.paintFormXObjectEnd) {
      matrix = saved.pop() ?? viewport.transform
      formDepth = Math.max(0, formDepth - 1)
    } else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject) {
      add(result.images, [0, 0, 1, 1])
    } else if (op === OPS.constructPath && args?.[2] && formDepth === 0 && args[0] !== OPS.endPath) {
      add(result.paths, args[2])
    }
  }
  return result
}

// A native vector plot may consist solely of independently painted bars, axes and ticks.
function vectorPlots(paths: BBox[]): BBox[] {
  const groups: { box: BBox; marks: number; shapes: number }[] = []
  for (const path of paths) {
    const cluster = { box: path, marks: 1, shapes: Number(h(path) > 2 && w(path) > 2) }
    for (let i = groups.length - 1; i >= 0; i--) {
      const other = groups[i]
      if (overlap(other.box, cluster.box) < -5 ||
        Math.min(other.box[3], cluster.box[3]) - Math.max(other.box[1], cluster.box[1]) < -5) continue
      cluster.box = union([other.box, cluster.box])
      cluster.marks += other.marks
      cluster.shapes += other.shapes
      groups.splice(i, 1)
    }
    groups.push(cluster)
  }
  return groups.filter(group => group.marks >= 5 && group.shapes >= 2 &&
    w(group.box) >= 40 && h(group.box) >= 30).map(group => group.box)
}

function figure(caption: BBox, available: Graphics, barriers: BBox[]): BBox | undefined {
  const gap = (box: BBox) => Math.max(caption[1] - box[3], box[1] - caption[3])
  const fits = (box: BBox) => w(box) >= 20 && h(box) >= 14 && overlap(caption, box) > Math.min(w(caption), w(box)) * 0.45 &&
    gap(box) >= -3 && gap(box) <= 58
  const images = available.images.filter(fits)
  const candidates = (images.length ? images : available.paths.filter(fits)).sort((a, b) => gap(a) - gap(b))
  const closest = candidates[0]
  if (!closest) return
  let region = union(candidates.filter(box => Math.abs(box[3] - closest[3]) <= 24 &&
    Math.min(closest[3], box[3]) - Math.max(closest[1], box[1]) > Math.min(h(closest), h(box)) * 0.6))
  const above = cy(closest) < cy(caption)
  for (const box of [...available.images].sort((a, b) => above ? b[3] - a[3] : a[1] - b[1])) {
    const distance = above ? region[1] - box[3] : box[1] - region[3]
    if (distance < -3 || distance > 18 || w(box) < 20 || h(box) < 14 ||
      overlap(region, box) < Math.min(w(region), w(box)) * 0.7) continue
    const low = above ? box[3] : region[3]
    if (!barriers.some(b => cy(b) >= low && cy(b) <= low + distance && overlap(b, box) > 0)) region = union([region, box])
  }
  return region
}

function table(caption: BBox, available: Graphics, barriers: BBox[], side?: 'above' | 'below'): BBox | undefined {
  const rules = available.paths.filter(box => h(box) <= 2 && w(box) >= Math.min(w(caption) * 0.54, 115) &&
    overlap(caption, box) >= Math.min(w(caption), w(box)) * 0.62)
  const starts = rules.flatMap(rule => {
    const gap = rule[3] < caption[1] ? caption[1] - rule[3] : rule[1] - caption[3]
    return gap >= -1 && gap < 24 ? [{ rule, gap }] : []
  }).sort((a, b) => a.gap - b.gap)
  for (const { rule } of starts) {
    const below = cy(rule) > cy(caption)
    if (side && below !== (side === 'below')) continue
    const direction = below ? 1 : -1
    const matching = rules.filter(other => Math.min(w(other), w(rule)) >= Math.max(w(other), w(rule)) * 0.92 &&
      Math.abs(cx(other) - cx(rule)) <= 8 && (cy(other) - cy(rule)) * direction >= 0 &&
      (cy(other) - cy(rule)) * direction < 550)
      .sort((a, b) => (cy(a) - cy(b)) * direction)
    const uninterrupted: BBox[] = []
    for (const other of matching) {
      const last = uninterrupted.at(-1)
      if (last && (Math.abs(cy(other) - cy(last)) > 160 && uninterrupted.length > 1 ||
        barriers.some(box => cy(box) > Math.min(cy(last), cy(other)) && cy(box) < Math.max(cy(last), cy(other)) &&
          overlap(box, rule) > Math.min(w(box), w(rule)) * 0.55))) break
      uninterrupted.push(other)
    }
    const box = union(uninterrupted)
    if (h(box) >= 13) return box
  }
}

export function visualRegions(blocks: Block[], width: number, height: number, graphics: Graphics, page: number): Block[] {
  const data = blocks.map(block => ({ block, text: plain(block) }))
  const captions = data.flatMap(item => {
    const match = matchCaption(item.text, item.block)
    return match ? [{ ...item, label: match[1] + ' ' + match[2], type: /^(table|표)/iu.test(match[1]) ? 'table' as const : 'figure' as const }] : []
  })
  // Captions are often split where a bold lead switches to the smaller caption font.
  const continuations = new Map<Block, typeof data>()
  for (const item of captions) {
    if (captionLine.test(item.text) && /[.!?。]$/u.test(item.text)) continue
    const tails: typeof data = []
    let last = item.block
    for (const next of data.filter(entry => entry.block.bbox[1] >= item.block.bbox[3] - 3)
      .sort((a, b) => a.block.bbox[1] - b.block.bbox[1])) {
      const gap = next.block.bbox[1] - last.bbox[3]
      if (gap > 5) break
      if (gap < -3 || Math.abs(next.block.bbox[0] - item.block.bbox[0]) > 5 ||
        next.text.length < 8 || matchCaption(next.text, next.block) ||
        next.block.lines[0].spans[0].size > Math.max(...item.block.lines[0].spans.map(span => span.size)) + 1.2) continue
      tails.push(next)
      last = next.block
    }
    continuations.set(item.block, tails)
  }
  function inFigure(box: BBox, item: typeof data[number]) {
    const shortLabel = item.text.length <= 45 && !matchCaption(item.text, item.block)
    return item.block.lines.every(line => line.spans.every(({ bbox }) => contains(box, bbox) ||
      (shortLabel && overlap(box, bbox) >= -5 && bbox[0] >= box[0] - 36 && bbox[2] <= box[2] + 36 &&
        bbox[1] <= box[3] + 9 && bbox[3] >= box[1] - 9)))
  }
  const plots = vectorPlots(graphics.paths)
  const captionBoxes = captions.map(item => item.block.bbox)
  const figureBarriers = [...captionBoxes, ...data.filter(item => item.text.length > 45).map(item => item.block.bbox)]
  const dropped = new Set<Block>()
  const replaced = new Map<Block, Block>()
  const claims: BBox[] = []
  const visuals: { bbox: BBox; media: Media }[] = []
  function register(type: Media['type'], label: string | null, caption: string | null, anchor: Block, bbox: BBox | undefined, cells: Block[],
    captionBox = anchor.bbox) {
    for (const cell of cells) dropped.add(cell)
    const alt_text = cells.map(plain).filter(Boolean).join('\n').slice(0, 12_000)
    const bounds = bbox ? union([bbox, captionBox, ...cells.map(cell => cell.bbox)]) : null
    const crop: BBox | null = bounds ? [Math.max(0, bounds[0] - 3), Math.max(0, bounds[1] - 3),
      Math.min(width, bounds[2] + 3), Math.min(height, bounds[3] + 3)] : null
    const media: Media = { type, label, caption, alt_text, page, bbox: crop, display: crop ? 'crop' : 'page' }
    replaced.set(anchor, { kind: 'media', page, bbox: crop ?? anchor.bbox, lines: [], media })
    if (bbox) {
      claims.push(bbox)
      if (type !== 'equation') visuals.push({ bbox, media })
    }
  }

  // Reserve ruled grids before figures absorb their vector backgrounds as panels.
  // Resolve captions with only one eligible side before those between two grids.
  const priority = (item: typeof captions[number]) => {
    if (item.type !== 'table') return 2
    const caption = union([item.block.bbox, ...(continuations.get(item.block) ?? []).map(tail => tail.block.bbox)])
    const above = table(caption, graphics, captionBoxes, 'above')
    const below = table(caption, graphics, captionBoxes, 'below')
    if (above && below) return 1
    return above || below ? 0 : 3
  }
  const ordered = captions.map(item => ({ item, rank: priority(item) })).sort((a, b) =>
    a.rank - b.rank || (a.item.type === 'table' ? -1 : 1) * (a.item.block.bbox[1] - b.item.block.bbox[1]))
  for (const { item } of ordered) {
    const { block, text, type, label } = item
    const available = {
      images: [...graphics.images, ...plots].filter(box => !claims.some(claim => contains(claim, box))),
      paths: graphics.paths.filter(box => !claims.some(claim => contains(claim, box))),
    }
    const continuation = continuations.get(block) ?? []
    const captionBox = union([block.bbox, ...continuation.map(item => item.block.bbox)])
    let bbox = type === 'figure' ? figure(captionBox, available, figureBarriers) : table(captionBox, available, captionBoxes)
    if (!bbox && captions.some(other => other !== item && other.label === label && other.block.lines[0].spans[0].bold)) continue
    // A prose sentence can begin with an abbreviated cross-reference.
    if (!bbox && /^fig\./iu.test(label) && captions.some(other => other !== item &&
      /^figure /iu.test(other.label) && other.label.split(' ').at(-1) === label.split(' ').at(-1))) continue
    // Detect unruled tables from rows with multiple horizontally separated cells.
    if (!bbox && type === 'table') {
      const direction = (sign: number) => {
        const gap = (b: BBox) => sign > 0 ? b[1] - block.bbox[3] : block.bbox[1] - b[3]
        const sameColumn = data.filter(candidate => candidate.block !== block && overlap(block.bbox, candidate.block.bbox) > 0 &&
          gap(candidate.block.bbox) >= -1 && gap(candidate.block.bbox) <= 180)
          .sort((a, b) => gap(a.block.bbox) - gap(b.block.bbox))
        const rows: typeof data[] = []
        for (const candidate of sameColumn) {
          if (candidate.text.length > 60 || captionLine.test(candidate.text) || dropped.has(candidate.block)) break
          const last = rows.at(-1)
          if (!last || Math.abs(cy(last[0].block.bbox) - cy(candidate.block.bbox)) > 7) {
            if (last && gap(candidate.block.bbox) - gap(last[0].block.bbox) > 21) break
            rows.push([candidate])
          } else last.push(candidate)
        }
        if (rows.filter(row => row.length >= 2).length < 2) return
        return { box: union(rows.flat().map(item => item.block.bbox)), gap: gap(rows[0][0].block.bbox) }
      }
      bbox = [direction(-1), direction(1)].filter(value => value && value.gap <= 28)
        .sort((a, b) => a!.gap - b!.gap)[0]?.box
    }
    const cells = bbox ? data.filter(candidate => candidate.block !== block && !dropped.has(candidate.block) &&
      !continuation.includes(candidate) && !matchCaption(candidate.text, candidate.block) &&
      (type === 'figure' ? inFigure(bbox!, candidate) : candidate.block.lines.every(line => contains(bbox!, line.bbox)))).map(candidate => candidate.block) : []
    const tail = continuation.length ? continuation : !/[.!?。]$/u.test(text) ? data.filter(candidate => {
      const next = candidate.block
      const gap = next.bbox[1] - block.bbox[3]
      const sameLine = Math.abs(next.bbox[1] - block.bbox[1]) < 3 && next.bbox[0] - block.bbox[2] >= 0 &&
        next.bbox[0] - block.bbox[2] <= 10
      return candidate.block !== block && (sameLine || gap >= -5 && gap <= 5 && Math.abs(next.bbox[0] - block.bbox[0]) < 5) &&
        next.lines[0].spans[0].size <= block.lines.at(-1)!.spans[0].size + 0.35 &&
        !captionLine.test(candidate.text) && !dropped.has(next) && !cells.includes(next)
    }).sort((a, b) => a.block.bbox[1] - b.block.bbox[1]).slice(0, 2) : []
    let caption = text
    for (const candidate of tail) {
      dropped.add(candidate.block)
      if (caption.endsWith('-') && /^\d/u.test(candidate.text)) caption += candidate.text
      else if (caption.endsWith('-') && /^\p{Ll}/u.test(candidate.text)) caption = caption.slice(0, -1) + candidate.text
      else caption += ' ' + candidate.text
    }
    register(type, label, caption, block, bbox, cells, union([block.bbox, ...tail.map(candidate => candidate.block.bbox)]))
  }

  // A ruled numeric grid can be a table even when the paper gives it no caption.
  const rules = graphics.paths.filter(box => h(box) <= 2 && w(box) >= 85 && !claims.some(claim => contains(claim, box)))
    .sort((a, b) => cy(a) - cy(b))
  for (const [index, rule] of rules.entries()) {
    if (claims.some(claim => contains(claim, rule))) continue
    const grid = [rule]
    for (const other of rules.slice(index + 1)) {
      if (cy(other) - cy(grid.at(-1)!) > 75) break
      if (Math.abs(cx(other) - cx(rule)) <= 4 && Math.abs(w(rule) - w(other)) <= 6) grid.push(other)
    }
    if (grid.length < 3) continue
    const box = union(grid)
    const cells = data.filter(candidate => !dropped.has(candidate.block) && !replaced.has(candidate.block) &&
      !captionLine.test(candidate.text) && candidate.block.lines.every(line => contains(box, line.bbox)))
    if (cells.length < 6 || cells.some(cell => cell.text.length > 50) ||
      cells.filter(cell => /^\d/u.test(cell.text)).length < 4) continue
    register('table', null, null, cells[0].block, box, cells.map(cell => cell.block))
  }

  // Without a caption, require chart-like labels inside the form or path cluster.
  // This excludes ordinary logos and shaded prose callouts.
  const panels: { box: BBox; cells: Block[] }[] = []
  for (const box of [...graphics.images, ...plots].sort((a, b) => a[0] - b[0])) {
    if (w(box) < 50 || h(box) < 30 || claims.some(claim => contains(claim, box))) continue
    const cells = data.filter(item => !dropped.has(item.block) && !replaced.has(item.block) &&
      inFigure(box, item))
    if (cells.length < 5 || cells.some(item => item.text.length > 100) ||
      cells.filter(item => /^[-+×]?[\d.]+(?:\s*[%a-zA-Z]+)?$/u.test(item.text)).length < 3) continue
    const panel = panels.find(other => box[0] - other.box[2] <= 12 && box[0] >= other.box[0] &&
      Math.abs(box[1] - other.box[1]) < 7 && Math.abs(box[3] - other.box[3]) < 7)
    if (panel) {
      panel.box = union([panel.box, box])
      panel.cells.push(...cells.map(item => item.block))
    } else panels.push({ box, cells: cells.map(item => item.block) })
  }
  for (const panel of panels) {
    const cells = [...new Set(panel.cells)]
    register('figure', null, null, cells[0], panel.box, cells)
  }

  const body = data.filter(item => item.text.length > 70 && item.block.lines.length >= 2)
  for (const item of data) {
    const { block, text } = item
    if (replaced.has(block) || dropped.has(block) || block.lines.length !== 1 || h(block.bbox) > 35) continue
    const numeral = text.match(/^\((\d+[a-z]?)\)$/iu)
    const [left, top, right, bottom] = block.bbox
    if (top < 45 || bottom > height - 45) continue
    const nearbyBody = body.filter(candidate => Math.abs(cy(candidate.block.bbox) - cy(block.bbox)) < 185 &&
      (overlap(candidate.block.bbox, block.bbox) > 0 || numeral && Math.abs(right - candidate.block.bbox[2]) <= 9))
      .map(candidate => candidate.block.bbox)
    const column = nearbyBody.sort((a, b) => Math.abs(cy(a) - cy(block.bbox)) - Math.abs(cy(b) - cy(block.bbox)))[0]
    if (!column) continue
    const centered = Math.abs(cx(block.bbox) - cx(column)) < w(column) * 0.18 &&
      left - column[0] > 13 && column[2] - right > 13
    const spans = block.lines[0].spans
    const math = spans.filter(span => span.math).reduce((sum, span) => sum + span.text.trim().length, 0)
    const symbolic = /[=∝∼≈≥≤∑∏∫√×±−∈]/u.test(text)
    if (numeral) {
      // A number at a column's right edge can anchor a centered expression, including fractions on nearby baselines.
      if (Math.abs(right - column[2]) > 12) continue
      const expression = data.filter(candidate => candidate !== item && !dropped.has(candidate.block) && !replaced.has(candidate.block) &&
        candidate.block.lines.length === 1 && candidate.block.bbox[0] > column[0] + 13 && candidate.block.bbox[2] < left + 2 &&
        Math.abs(cy(candidate.block.bbox) - cy(block.bbox)) < 15 && candidate.text.length <= 180)
      if (!expression.some(candidate => /[=∝∼≈≥≤∑∏∫√×±−∈]/u.test(candidate.text) ||
        candidate.block.lines[0].spans.some(span => span.math))) continue
      const first = expression[0].block
      const cells = [first, ...expression.slice(1).map(candidate => candidate.block), block]
      register('equation', '(' + numeral[1] + ')', null, first, union(cells.map(cell => cell.bbox)), cells)
    } else if (centered && text.length >= 5 && text.length <= 150 && !/^\d+\s*[×x]\s*\d+$/iu.test(text) &&
      (symbolic || math >= Math.max(5, text.length * 0.5)) &&
      (left > column[0] + w(column) * 0.12 || /^where\b/iu.test(text))) {
      // Defer numbered displays until the number anchors the entire region.
      if (data.some(candidate => /^\(\d+[a-z]?\)$/iu.test(candidate.text) && Math.abs(cy(candidate.block.bbox) - cy(block.bbox)) < 10 &&
        candidate.block.bbox[0] > right && Math.abs(candidate.block.bbox[2] - column[2]) <= 12)) continue
      if (data.some(candidate => candidate !== item && !dropped.has(candidate.block) && candidate.text.length >= 35 &&
        (candidate.block.bbox[0] >= column[0] - 10 && candidate.block.bbox[2] < left + 2 ||
          candidate.block.bbox[2] <= column[2] + 10 && candidate.block.bbox[0] > right - 2) &&
        candidate.block.lines.some(line => Math.abs(cy(line.bbox) - cy(block.bbox)) < 7))) continue
      const cells = data.filter(candidate => !dropped.has(candidate.block) && !replaced.has(candidate.block) &&
        candidate.block.lines.length === 1 && (candidate.text.length < 16 && candidate.block.bbox[0] >= left - 3 &&
          candidate.block.bbox[2] <= right + 12 && Math.abs(cy(candidate.block.bbox) - cy(block.bbox)) < 9 ||
          /^where\b.{1,120}=/iu.test(candidate.text) && candidate.block.bbox[1] > bottom &&
            candidate.block.bbox[1] - bottom < 7 && overlap(candidate.block.bbox, block.bbox) > w(block.bbox) / 2))
        .map(candidate => candidate.block)
      register('equation', null, null, block, union([block.bbox, ...cells.map(cell => cell.bbox)]), [block, ...cells.filter(cell => cell !== block)])
    }
  }
  // PDF reading order can join a chart label to adjacent prose in the same paragraph.
  // Partition those blocks at span boundaries and retain the source geometry of the prose.
  return blocks.flatMap(block => {
    const replacement = replaced.get(block)
    if (replacement) return [replacement]
    if (dropped.has(block)) return []
    const nearby = visuals.filter(({ bbox }) => overlap(bbox, block.bbox) >= 0 &&
      bbox[3] >= block.bbox[1] && bbox[1] <= block.bbox[3])
    if (!nearby.length) return [block]
    const lines = block.lines.flatMap(line => {
      const spans = line.spans.filter(span => {
        const region = nearby.find(({ bbox }) => contains(bbox, span.bbox, 0))
        if (!region) return true
        region.media.alt_text = (region.media.alt_text + ' ' + span.text).trim().slice(0, 12_000)
        return false
      })
      return spans.length ? [{ spans, bbox: union(spans.map(span => span.bbox)) }] : []
    })
    return lines.length ? [{ ...block, lines, bbox: union(lines.map(line => line.bbox)) }] : []
  })
}
