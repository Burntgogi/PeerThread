import { joinParagraph, type BreakJoiner } from './korean.ts'
import { refsTitle } from './references.ts'
import { appendixTitle, sectionLine } from './classify.ts'
import type { Block, Candidate, ExtractedDoc } from './types.ts'

interface Marker { block: Block; offset: number }
interface Footnote { offset: number; text: string }
const definition = /^(?:(\d{1,3})\)\s*(?=\S)|(\d{1,3})\s+(?=\p{Lu})|([⁰¹²³⁴⁵⁶⁷⁸⁹]{1,3}|[*†‡])\s*(?=\p{L}))/u
const markers = /(?:(?<=[\p{L}.'’”!?…)」])|(?<=\p{L},))(\d{1,3})\)|[⁰¹²³⁴⁵⁶⁷⁸⁹]{1,3}|(?<=\p{L})[*†‡](?=[\s.,;)]|$)/gu
const superscripts = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const markerLabel = (value: string) => value.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/gu, digit => String(superscripts.indexOf(digit)))

export function extractFootnotes(blocks: Candidate[], pages: ExtractedDoc['pages'], bodySize: number,
  frontMatter: Set<Candidate>, joins: BreakJoiner) {
  const byBlock = new Map<Block, Footnote[]>()
  const folded = new Set<Candidate>()
  const onPage = new Map<string, Marker | null>()
  let page = 0
  let references = false
  for (const [index, item] of blocks.entries()) {
    if (refsTitle.test(item.text)) {
      references = true
      onPage.clear()
    } else if (references && appendixTitle.test(item.text) && sectionLine(item.text, item.size > bodySize || item.spans.some(span => span.bold))) {
      references = false
    }
    if (references) continue
    if (item.block.page !== page) {
      page = item.block.page
      onPage.clear()
    }
    if (item.block.kind !== 'text' || item.mono || item.numeric || frontMatter.has(item) || folded.has(item)) continue
    if (item.size >= bodySize * 0.92) {
      for (const match of item.text.matchAll(markers)) {
        const label = match[1] ?? markerLabel(match[0])
        // Keep ambiguous definitions visible in reading order.
        onPage.set(label, onPage.has(label) ? null : { block: item.block, offset: match.index })
      }
      continue
    }
    const match = definition.exec(item.text)
    const label = match && markerLabel(match[1] ?? match[2] ?? match[3])
    const anchor = label && onPage.get(label)
    if (!anchor || item.block.bbox[1] < (pages[page - 1]?.height ?? 800) * 0.5) continue
    const notes = byBlock.get(anchor.block) ?? []
    let text = item.text
    let bottom = item.block.bbox[3]
    for (let i = index + 1; i < blocks.length; i++) {
      const tail = blocks[i]
      const box = tail.block.bbox
      const indent = box[0] - item.block.bbox[0]
      if (tail.block.page !== page || tail.block.kind !== 'text' || definition.test(tail.text) ||
        Math.abs(tail.size - item.size) > 0.5 || box[1] - bottom < -1 || box[1] - bottom > item.size ||
        indent < -1 || indent > item.size * 3 || tail.numeric || frontMatter.has(tail)) break
      text = joinParagraph(text, tail.text, joins)
      bottom = box[3]
      folded.add(tail)
    }
    notes.push({ offset: anchor.offset, text })
    byBlock.set(anchor.block, notes)
    folded.add(item)
    onPage.delete(label)
  }
  return { blocks: blocks.filter(item => !folded.has(item)), byBlock }
}
