import { charLen } from '@xpaper/shared'
import type { Block, Line, Span } from './types.ts'

const ligatures: Record<string, string> = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl' }
const controlJunk = /[\u0000-\u0009\u000b-\u001f\u007f\ufffd]/gu
export const normalize = (value: string) => value.replace(controlJunk, '').replace(/[ﬀ-ﬄ]/gu, match => ligatures[match]).normalize('NFC')

function spanLine(line: Line) {
  let value = ''
  let previous: Span | undefined
  for (const span of line.spans) {
    const spanText = span.text.replace(controlJunk, '')
    if (!spanText) continue
    const gap = previous ? span.bbox[0] - previous.bbox[2] : 0
    // Tight kerning after a full stop still separates sentences ("tasks.Solely" -> "tasks. Solely").
    const sentenceGap = /[a-z\p{Script=Hangul}][.!?]$/u.test(value) && /^\p{Lu}\p{Ll}/u.test(spanText) && gap > -0.5
    if (previous && value && !/\s$/u.test(value) && (gap > span.size * 0.18 || sentenceGap)) value += ' '
    value += spanText
    previous = span
  }
  return value
}

// Some HWP-exported fonts map the space glyph to a rare CJK ideograph, so "AI 제국의 폐쇄적" extracts as
// "AI 제국의埠폐쇄적". Per font, a Han character that dominates that font's Han usage, stands between non-Han
// characters and is not bracketed like a gloss ("리(理)") is a space.
export function spaceGlyphs(blocks: Block[]) {
  const fonts = new Map<string, { han: Map<string, number>; isolated: Map<string, number> }>()
  let hangul = 0
  const han = (value?: string) => value !== undefined && /\p{Script=Han}/u.test(value)
  for (const block of blocks) for (const line of block.lines) for (const span of line.spans) {
    const entry = fonts.get(span.fontName ?? '') ?? { han: new Map(), isolated: new Map() }
    fonts.set(span.fontName ?? '', entry)
    const chars = Array.from(span.text)
    for (const [index, char] of chars.entries()) {
      if (/\p{Script=Hangul}/u.test(char)) hangul++
      else if (han(char)) {
        entry.han.set(char, (entry.han.get(char) ?? 0) + 1)
        const between = (value?: string) => value === undefined || !han(value) && !/[()[\]{}（）〔〕]/u.test(value)
        if (between(chars[index - 1]) && between(chars[index + 1])) entry.isolated.set(char, (entry.isolated.get(char) ?? 0) + 1)
      }
    }
  }
  const result = new Map<string, string>()
  const candidates = [...fonts].map(([font, entry]) => {
    const [char, count] = [...entry.han].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
    const total = [...entry.han.values()].reduce((sum, value) => sum + value, 0)
    return { font, char, count, dominant: count >= total * 0.6 && (entry.isolated.get(char) ?? 0) >= count * 0.8 }
  }).filter(item => item.count && item.dominant)
  for (const item of candidates) if (item.count >= 8 && hangul >= item.count * 3) result.set(item.font, item.char)
  // A sibling font (the bold heading face) with only a few headings shares the same broken mapping.
  const confirmed = new Set(result.values())
  for (const item of candidates) if (!result.has(item.font) && confirmed.has(item.char)) result.set(item.font, item.char)
  return result
}
export function repairSpaces(blocks: Block[]): Block[] {
  const glyphs = spaceGlyphs(blocks)
  if (!glyphs.size) return blocks
  const any = new RegExp('[' + [...new Set(glyphs.values())].join('') + ']', 'gu')
  return blocks.map(block => ({
    ...block,
    lines: block.lines.map(line => ({ ...line, spans: line.spans.map(span => {
      const char = glyphs.get(span.fontName ?? '')
      return char ? { ...span, text: span.text.split(char).join(' ') } : span
    }) })),
    ...(block.kind === 'media' ? { media: { ...block.media,
      caption: block.media.caption?.replace(any, ' ') ?? block.media.caption,
      alt_text: block.media.alt_text?.replace(any, ' ') ?? block.media.alt_text } } : {}),
  }) as Block)
}

// Korean text is often justified with breaks between any two syllables ("슬 / 림화를", "테슬라 / 의"), so a line
// break between Hangul is not a word boundary by itself. Words seen whole inside lines decide each break; a
// document that only breaks between words (no break evidence) keeps every space.
const bareWord = (token: string | undefined) => (token ?? '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
const koreanParticle = /^(?:의|을|를|은|는|가|에|에서|에게|와|과|로|으로|도|만|까지|부터|처럼|보다|이다|이며|이고|였다|이었다|적|적인|적으로|들|들의|들은|들이|들을|들과|들에)$/u
const koreanEnding = /[다며고서는은을를의에와과로도만가요면니지게듯]$/u
export type BreakJoiner = (previous: string, next: string) => boolean
export function koreanBreaks(blocks: Block[]): BreakJoiner {
  const words = new Set<string>()
  const breaks: [string, string][] = []
  for (const block of blocks) {
    if (block.kind !== 'text') continue
    const lines = block.lines.map(line => spanLine(line).replace(/\s+/gu, ' ').trim()).filter(Boolean)
    for (const [index, line] of lines.entries()) {
      const tokens = line.split(' ')
      for (let token = 1; token < tokens.length - 1; token++) {
        const word = bareWord(tokens[token])
        if (/\p{Script=Hangul}/u.test(word)) words.add(word)
      }
      const next = lines[index + 1]
      if (next && /\p{Script=Hangul}$/u.test(line) && /^\p{Script=Hangul}/u.test(next)) breaks.push([line, next])
    }
  }
  const split = ([a, b]: [string, string]) => [bareWord(a.split(' ').at(-1)), bareWord(b.split(' ')[0])]
  const evidence = breaks.filter(pair => { const [a, b] = split(pair); return words.has(a + b) || koreanParticle.test(b) }).length
  if (breaks.length < 3 || evidence < Math.max(1, breaks.length * 0.05)) return () => false
  return (previous, next) => {
    if (!/\p{Script=Hangul}$/u.test(previous) || !/^\p{Script=Hangul}/u.test(next)) return false
    const [a, b] = split([previous, next])
    if (words.has(a + b) || koreanParticle.test(b)) return true
    if (words.has(a) && words.has(b)) return false
    if (charLen(a) >= 2 && koreanEnding.test(a) && (words.has(a) || words.has(b))) return false
    // Two nouns run together ("최연소여성") read better than a word cut in two ("프로젝 트").
    return true
  }
}

export function blockText(block: Block, preserve: boolean, joins: BreakJoiner = () => false) {
  const lines = block.lines.map(line => {
    const value = spanLine(line)
    return preserve ? value.trimEnd() : value.replace(/\s+/gu, ' ').trim()
  }).filter(Boolean)
  if (preserve) return normalize(lines.join('\n').trim())
  return normalize(lines.reduce((joined, line) => {
    if (!joined) return line
    if (/\p{L}-$/u.test(joined) && /^\p{Ll}/u.test(line)) {
      const word = joined.match(/[\p{L}-]+-$/u)?.[0] ?? ''
      if (!/^(?:self|cross|non|pre|well|end|state-of-the)-$/i.test(word) && !word.slice(0, -1).includes('-')) {
        return joined.slice(0, -1) + line
      }
      return joined + line
    }
    return joined + (joins(joined, line) ? '' : ' ') + line
  }, ''))
}

// A text block that does not end a sentence and a following block that starts mid-sentence
// are one paragraph broken by a column or page boundary (e.g. "...normalization layers" | "[16], which ...").
const sentenceEnd = /[.!?。！？:]["'”’)\]]*$/u
const continuationStart = /^[\p{Ll}[(,;)]/u
const danglingEnd = /(?:[,–—]|\p{L}-|\b(?:the|a|an|of|and|or|to|in|for|with|by|on|from|that|which|is|are|as))$/iu
const compoundPrefix = /^(?:self|cross|non|pre|well|end|state-of-the)-$/i
export function continuesParagraph(previous: string, next: string) {
  if (!previous || !next || sentenceEnd.test(previous)) return false
  if (continuationStart.test(next) || danglingEnd.test(previous)) return true
  return /\p{Script=Hangul}$/u.test(previous) && /^\p{Script=Hangul}/u.test(next)
}
export function joinParagraph(previous: string, next: string, joins: BreakJoiner = () => false) {
  if (/\p{L}-$/u.test(previous) && /^\p{Ll}/u.test(next)) {
    const word = previous.match(/[\p{L}-]+-$/u)?.[0] ?? ''
    return compoundPrefix.test(word) || word.slice(0, -1).includes('-') ? previous + next : previous.slice(0, -1) + next
  }
  return previous + (joins(previous, next) ? '' : ' ') + next
}
