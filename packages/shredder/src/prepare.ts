import type { Candidate, ExtractedDoc } from './types.ts'
import { repairSpaces, koreanBreaks, blockText, normalize } from './korean.ts'
import { measurement, sectionLine } from './classify.ts'

// HWP and Word exports put the source file name or a hex string in Title, and an account name in Author.
export const usableTitle = (value?: string) => value?.trim() && !/^<[0-9a-f]+>$|\.(?:hwpx?|docx?|pdf|txt|tex)$|^(?:untitled|microsoft word\b.*|제목 없음)$/iu.test(value.trim()) ? value.trim() : undefined
export const usableAuthor = (value?: string) => value?.trim() && !/^(?:user|admin(?:istrator)?|owner|author|unknown|사용자|[a-z]{1,3}\d*)$/iu.test(value.trim()) ? value.trim() : undefined

const byline = (value: string) =>
  /^\p{Script=Hangul}{2,5}(?:\s*[,·]\s*\p{Script=Hangul}{2,5})*$/u.test(value) ||
  /^(?:\p{Lu}[\p{L}.'’-]*\s+){1,3}\p{Lu}[\p{L}'’-]+$/u.test(value) &&
  !/\b(?:google|research|university|brain|microsoft|laboratory|institute|department|science)\b/iu.test(value)

// Centered titles can be split into separate blocks when the next line is shorter.
function joinTitle(blocks: Candidate[], title: Candidate) {
  let previous = title.block.bbox
  const next = blocks.indexOf(title) + 1
  while (next < blocks.length) {
    const part = blocks[next]
    const box = part.block.bbox
    const gap = box[1] - previous[3]
    if (part.block.page !== 1 || part.block.kind !== 'text' || Math.abs(part.size - title.size) > 0.5 || sectionLine(part.text, false) ||
      Math.abs(gap) > title.size * 0.65 || (Math.abs(box[0] - previous[0]) > title.size &&
        Math.abs(box[0] + box[2] - previous[0] - previous[2]) > title.size * 2)) break
    const bounds = title.block.bbox
    title.block = { ...title.block, bbox: [Math.min(bounds[0], box[0]), Math.min(bounds[1], box[1]),
      Math.max(bounds[2], box[2]), Math.max(bounds[3], box[3])], lines: [...title.block.lines, ...part.block.lines] }
    title.text += ' ' + part.text
    title.spans = [...title.spans, ...part.spans]
    previous = box
    blocks.splice(next, 1)
  }
}

// Some bilingual journals repeat the title and byline immediately before a translated abstract.
function translatedBylines(blocks: Candidate[], bodySize: number, frontMatter: Set<Candidate>) {
  for (const [index, item] of blocks.entries()) {
    if (item.block.page === 1 || !/^(?:abstract|초록)$/iu.test(item.text)) continue
    const bylineArea: Candidate[] = []
    for (let i = index - 1; i >= 0 && blocks[i].block.page === item.block.page; i--) {
      const previous = blocks[i]
      if (previous.size >= bodySize * 1.25 && previous.text.length > 15) {
        if (bylineArea.some(candidate => byline(candidate.text))) {
          for (const candidate of bylineArea) {
            if (byline(candidate.text) || /@|\b(?:university|institute|department|laboratory|corresponding author)\b|대학교|연구소|교신저자/iu.test(candidate.text)) {
              frontMatter.add(candidate)
            }
          }
        }
        break
      }
      if (previous.block.kind !== 'text' || previous.text.length > 140 || bylineArea.length >= 8) break
      bylineArea.push(previous)
    }
  }
}

export function prepare(doc: ExtractedDoc) {
  const docBlocks = repairSpaces(doc.blocks)
  const breakJoins = koreanBreaks(docBlocks)
  const sourceBlocks = docBlocks.filter(block => block.kind !== 'image').map(block => {
    const spans = block.lines.flatMap(line => line.spans)
    const size = spans.reduce((max, span) => Math.max(max, span.size), 0)
    const mono = spans.length > 0 && spans.every(span => span.mono)
    const text = block.kind === 'media' ? normalize([block.media.caption, block.media.alt_text].filter(Boolean).join('\n')) : blockText(block, mono, breakJoins)
    const margin = block.bbox[1] < 45 || block.bbox[3] > (doc.pages[block.page - 1]?.height ?? 800) - 65
    const key = margin && block.kind === 'text' ? text.replace(/\d/gu, '#') + '|' + Math.round(block.bbox[1] / 5) : null
    return { block, spans, size, mono, text, key, numeric: block.kind === 'text' && measurement(text) }
  }).filter(item => item.text.trim() && (item.block.kind === 'media' || /[^\s\u0000-\u001f]/u.test(item.text)) &&
    !(item.block.page === 1 && /^(?:open access$|received\s*:|accepted\s*:|published\s*:|©|copyright\b|this is an open[- ]access article)/iu.test(item.text.trim())))
  const repeated = new Map<string, Set<number>>()
  for (const { block, key } of sourceBlocks) {
    if (!key) continue
    const pages = repeated.get(key) ?? new Set()
    pages.add(block.page)
    repeated.set(key, pages)
  }
  const blocks = sourceBlocks.filter(({ text, key }) =>
    !(key && ((repeated.get(key)?.size ?? 0) >= 3 || /^\d+$/u.test(text))) && !/^arXiv:\d/i.test(text))
  const weights = new Map<number, number>()
  for (const item of blocks) {
    if (item.block.kind !== 'text' || item.numeric) continue
    const size = Math.round(item.size * 2) / 2
    weights.set(size, (weights.get(size) ?? 0) + item.text.length)
  }
  const bodySize = [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
  const titleBlock = blocks.filter(item => item.block.page === 1 && !item.numeric && item.block.bbox[1] < 185 && item.size >= bodySize * 1.3 && item.text.length > 12)
    .sort((a, b) => b.size - a.size)[0]
  if (titleBlock) joinTitle(blocks, titleBlock)
  const titleStart = titleBlock?.block.bbox[1] ?? 0
  const firstBody = blocks.find(({ text, block }) => block.page === 1 && block.bbox[1] > titleStart &&
    /^(?:abstract|초록|(?:1\.?\s+)?introduction|서론)$/iu.test(text))
  const authorBlocks = titleBlock && firstBody ? blocks.filter(item => item.block.page === 1 &&
    item.block.bbox[1] > titleStart && item.block.bbox[1] < firstBody.block.bbox[1] - 5) : []
  const inferredAuthors = authorBlocks.map(item => item.text).filter(byline)
  const frontMatter = new Set<Candidate>(authorBlocks)
  if (titleBlock) {
    for (const item of blocks) {
      if (item.block.page === 1 && item.block.kind === 'text' && item.block.bbox[3] <= titleStart) frontMatter.add(item)
    }
  }
  translatedBylines(blocks, bodySize, frontMatter)
  return { blocks, bodySize, titleBlock, frontMatter, inferredAuthors, breakJoins }
}
