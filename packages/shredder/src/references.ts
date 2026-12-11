import type { Candidate, Line, PostDraft } from './types.ts'
import { blockText, joinParagraph, type BreakJoiner } from './korean.ts'
import { appendixTitle } from './classify.ts'

export const refsTitle = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:references|bibliography|참고\s?문헌)(?:\s*\((?:references|참고\s?문헌)\))?$/iu
const numberedRef = /^\s*(?:\[(\d{1,4})\]|(\d{1,3})[.)])\s*/
const authorRef = /^\s*(?:(?:da|de|del|della|der|di|dos|du|la|le|van|von)\s+)*[\p{Lu}][\p{L}'’\-]+[,. ]+.{0,180}?\b(?:19|20)\d{2}[a-z]?\b/u
// Korean entries: "홍길동 (2024).", "김철수·이영희 (2020, 3, 1)."
const koreanRef = /^\s*(\p{Script=Hangul}{2,8}(?: \p{Script=Hangul}{1,8})?)(?:\s*[·ㆍ,]\s*\p{Script=Hangul}{2,5})*(?:\s*외)?\s*\(((?:19|20)\d{2}[a-z]?)/u
const numericCitation = /\[(\d+(?:\s*[,–—-]\s*\d+)*)\]/gu
const authorCitation = /\(([^()]*\p{L}[^()]*\b(?:19|20)\d{2}[a-z]?[^()]*)\)/gu
const mediaMention = /(?<![\p{L}\p{N}])(figure|fig\.?|table|equation|eqn?\.?|그림|표|식)\s*\(?(\d+[a-z]?)(?![\p{L}\p{N}])/giu
const mediaType = (word: string) => /^(?:fig|그림)/iu.test(word) ? 'figure' : /^(?:table|표)/iu.test(word) ? 'table' : 'equation'

type Entry = { label: string; text: string }
function appendEntry(refs: Entry[], item: Candidate, breakJoins: BreakJoiner) {
  const { block, size, text } = item
  // Entries use hanging indents, so every line back at the block's left edge may start a new entry even
  // when two one-line entries were merged into one block. Pieces that do not start an entry re-attach below.
  const left = block.lines[0]?.bbox[0] ?? 0
  const groups: Line[][] = []
  for (const line of block.lines) {
    if (!groups.length || Math.abs(line.bbox[0] - left) < size * 0.5) groups.push([line])
    else groups.at(-1)!.push(line)
  }
  const pieces = groups.length > 1 ? groups.map(lines => blockText({ ...block, lines }, false, breakJoins)) : [text]
  for (const piece of pieces) {
    const numbered = piece.match(numberedRef)
    const author = piece.match(authorRef)?.[0]
    const korean = piece.match(koreanRef)
    const authorLabel = korean ? korean[1] + ' ' + korean[2] :
      author && (author.match(/^(?:(?:da|de|del|della|der|di|dos|du|la|le|van|von)\s+)*\p{L}[\p{L}'’\-]*/u)?.[0] + ' ' + author.match(/\b(?:19|20)\d{2}[a-z]?\b/u)?.[0])
    if (numbered || authorLabel || !refs.length) {
      refs.push({ label: numbered?.[1] ?? numbered?.[2] ?? authorLabel ?? String(refs.length + 1), text: numbered ? piece.slice(numbered[0].length) : piece })
    } else {
      const last = refs.at(-1)!
      // A URL wrapped at the column edge continues without a space ("?inp" | "ut=1195").
      const url = /(?:https?:\/\/|doi\.org\/)\S*$/iu.test(last.text) && /^[\w\-.~%?&=/#:+]+(?:\s|$)/u.test(piece)
      last.text = url ? last.text + piece : joinParagraph(last.text, piece, breakJoins)
    }
  }
}

export function referenceReader(blocks: Candidate[], breakJoins: BreakJoiner) {
  const refs: Entry[] = []
  let reading = false
  function consume(index: number, heading: boolean, styled: boolean) {
    const { block, text, numeric } = blocks[index]
    if (block.kind === 'media') return false
    if (refsTitle.test(text) && block.lines.length <= 2 &&
      (styled || blocks.slice(index + 1, index + 6).some(next => numberedRef.test(next.text) || authorRef.test(next.text) || koreanRef.test(next.text)))) {
      reading = true
      return true
    }
    if (reading && (heading && (numeric || !numberedRef.test(text)) || styled && appendixTitle.test(text) && block.lines.length <= 2)) reading = false
    if (reading) appendEntry(refs, blocks[index], breakJoins)
    return reading
  }
  return { refs, consume }
}

function citations(text: string, labels: Map<string, string>) {
  const result: { label: string; ref_id: null }[] = []
  for (const match of text.matchAll(numericCitation)) {
    for (const part of match[1].split(/\s*,\s*/u)) {
      const [low, high] = part.split(/\s*[–—-]\s*/u).map(Number)
      if (Number.isSafeInteger(low) && Number.isSafeInteger(high) && high >= low && high - low <= 30) {
        for (let value = low; value <= high; value++) result.push({ label: String(value), ref_id: null })
      } else result.push({ label: part, ref_id: null })
    }
  }
  for (const match of text.matchAll(authorCitation)) {
    for (const part of match[1].split(/;\s*/u)) {
      const surname = part.match(/\p{L}[\p{L}'’\-]*/u)?.[0]
      const year = part.match(/\b(?:19|20)\d{2}[a-z]?\b/u)?.[0]
      const key = (surname + ' ' + year).toLowerCase()
      result.push({ label: labels.get(key) ?? part, ref_id: null })
    }
  }
  return result
}

export function linkReferences(posts: PostDraft[], refs: Entry[]) {
  const labels = new Map(refs.map(ref => [ref.label.toLowerCase(), ref.label]))
  const mediaLabels = new Map<string, PostDraft[]>()
  for (const post of posts) {
    if (!post.media?.label) continue
    const number = post.media.label.match(/\d+[a-z]?/iu)?.[0].toLowerCase()
    const key = post.media.type + ':' + number
    const related = mediaLabels.get(key) ?? []
    related.push(post)
    mediaLabels.set(key, related)
  }
  for (const post of posts) {
    if (post.media) continue
    post.meta.citations = citations(post.text, labels)
    for (const match of post.text.matchAll(mediaMention)) {
      const related = mediaLabels.get(mediaType(match[1]) + ':' + match[2].toLowerCase()) ?? []
      const closest = related.reduce<PostDraft | undefined>((best, item) =>
        !best || Math.abs(post.seq - item.seq) < Math.abs(post.seq - best.seq) ? item : best, undefined)
      if (!closest || post.mediaRefs?.includes(closest.seq)) continue
      const forward = (post.mediaRefs ??= [])
      const backward = (closest.mentionedBy ??= [])
      forward.push(closest.seq)
      backward.push(post.seq)
    }
  }
}
