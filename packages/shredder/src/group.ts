import type { Block, Candidate, Kind } from './types.ts'
import { classifier, listItem, algoLine } from './classify.ts'
import { continuesParagraph, joinParagraph, type BreakJoiner } from './korean.ts'
import { refsTitle } from './references.ts'

function* algorithmRows(blocks: Candidate[], index: number, rules: ReturnType<typeof classifier>,
  frontMatter: Set<Candidate>, consumed: Set<number>) {
  const block = blocks[index].block
  let regionBottom = block.bbox[3]
  let prevBlock = block
  for (let next = index + 1; next < blocks.length; next++) {
    const candidate = blocks[next]
    if (consumed.has(next) || candidate.block.kind !== 'text' || candidate.block.page !== block.page ||
      frontMatter.has(candidate) || rules.isHeading(candidate) || refsTitle.test(candidate.text) ||
      /^\d+\.\s+\p{Lu}[^:]+:/u.test(candidate.text)) break
    const gap = candidate.block.bbox[1] - regionBottom
    const sameLine = Math.abs(candidate.block.bbox[1] - prevBlock.bbox[1]) < 12
    const matchesAlgo = algoLine.test(candidate.text)
    if (!matchesAlgo && !sameLine && !(gap <= 12 && rules.isMathFragment(candidate))) break
    if (gap > (matchesAlgo ? 28 : 18)) break
    yield next
    regionBottom = Math.max(regionBottom, candidate.block.bbox[3])
    prevBlock = candidate.block
  }
}

export function groupBlocks(blocks: Candidate[], frontMatter: Set<Candidate>, breakJoins: BreakJoiner,
  rules: ReturnType<typeof classifier>, consumed: Set<number>, index: number) {
  const item = blocks[index]
  const { block, mono } = item
  let text = item.text
  const { isHeading, isAlgoRegionStart, isMathFragment, isRunInHeading, isTemplateLine } = rules
  const templateGroup = isTemplateLine(item) && index + 1 < blocks.length && !consumed.has(index + 1) &&
    blocks[index + 1].block.page === block.page && isTemplateLine(blocks[index + 1])
  let kind: Kind = 'text'
  if (block.kind === 'media') kind = 'media'
  else if (isHeading(item)) kind = 'heading'
  else if (mono || isAlgoRegionStart(item) || templateGroup) kind = 'code'
  else if (listItem.test(text)) kind = 'list'
  // Pull in column/page continuations so one paragraph stays one thread. Up to three
  // intervening media blocks (a figure between columns) are skipped and emitted after it.
  const parts: { start: number; block: Block }[] = [{ start: 0, block }]
  if (kind === 'code' && isAlgoRegionStart(item)) {
    let prevBlock = block
    for (const next of algorithmRows(blocks, index, rules, frontMatter, consumed)) {
      const candidate = blocks[next]
      const inline = Math.abs(candidate.block.bbox[1] - prevBlock.bbox[1]) < 6 && candidate.block.bbox[0] >= prevBlock.bbox[2] - 4
      const sep = inline ? (/^[.,;:)\]]/u.test(candidate.text) ? '' : ' ') : '\n'
      text = text + sep + candidate.text
      parts.push({ start: text.length - candidate.text.length, block: candidate.block })
      consumed.add(next)
      prevBlock = candidate.block
    }
  } else if (kind === 'code' && templateGroup) {
    for (let next = index + 1; next < blocks.length; next++) {
      const candidate = blocks[next]
      if (consumed.has(next) || candidate.block.page !== block.page || !isTemplateLine(candidate)) break
      text = text + '\n' + candidate.text
      parts.push({ start: text.length - candidate.text.length, block: candidate.block })
      consumed.add(next)
    }
  }
  if (kind === 'text' || kind === 'list') {
    let current = index
    if (kind === 'text' && isRunInHeading(item)) {
      const next = index + 1
      const candidate = blocks[next]
      if (candidate && candidate.block.kind === 'text' && !consumed.has(next) && !frontMatter.has(candidate) &&
        !candidate.mono && !candidate.numeric && !listItem.test(candidate.text) && !refsTitle.test(candidate.text) &&
        !isHeading(candidate)) {
        text = text + ' ' + candidate.text
        parts.push({ start: text.length - candidate.text.length, block: candidate.block })
        consumed.add(next)
        current = next
      }
    }
    for (let joins = 0; joins < 6; joins++) {
      let next = current + 1
      while (next < blocks.length && next - current <= 3 && (blocks[next].numeric || blocks[next].block.kind === 'media')) next++
      // An algorithm floating at the top of the next page may interrupt an inline
      // expression. Leave its rows for the code post and consume only the formula.
      const float = blocks[next]
      if (float && float.block.page === blocks[current].block.page + 1 &&
        float.block.bbox[1] < 120 && isAlgoRegionStart(float)) {
        let lastRow = next
        for (const row of algorithmRows(blocks, next, rules, frontMatter, consumed)) lastRow = row
        const tail = blocks[lastRow + 1]
        if (lastRow === next || !tail || tail.block.page !== float.block.page ||
          !isMathFragment(tail) || !continuesParagraph(text, tail.text) ||
          Math.abs(tail.block.bbox[0] - blocks[current].block.bbox[0]) > item.size) break
        next = lastRow + 1
      }
      const candidate = blocks[next]
      if (!candidate || candidate.block.kind !== 'text' || consumed.has(next) || frontMatter.has(candidate) ||
        candidate.mono || candidate.numeric || listItem.test(candidate.text) || isHeading(candidate) ||
        refsTitle.test(candidate.text)) break
      const mathFrag = candidate.block.page === blocks[current].block.page && isMathFragment(candidate)
      if (!mathFrag) {
        if (!continuesParagraph(text, candidate.text)) break
        if (kind === 'list') {
          const previous = blocks[current]
          const gap = candidate.block.bbox[1] - previous.block.bbox[3]
          // Accept a short final printed line, without pulling the following paragraph into the list.
          if (next !== current + 1 || previous.block.page !== candidate.block.page ||
            candidate.block.lines.length !== 1 || !/^\p{Ll}.{0,48}[.!?]$/u.test(candidate.text) ||
            gap < -previous.size || gap > previous.size || Math.abs(previous.block.bbox[0] - candidate.block.bbox[0]) > previous.size * 2) break
        }
      }
      text = joinParagraph(text, candidate.text, breakJoins)
      parts.push({ start: text.length - candidate.text.length, block: candidate.block })
      consumed.add(next)
      current = next
    }
  }
  return { text, parts, kind }
}
