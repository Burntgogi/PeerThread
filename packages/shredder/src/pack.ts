import { defaultSettings, hasSimpleGraphemes } from '@xpaper/shared'
import type { Options } from './types.ts'

interface Fragment { start: number; end: number }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })
const abbreviations = /(?:\b(?:et al|fig|eq|sec|tab|i\.e|e\.g|cf|vs|resp|w\.r\.t|dr|mr|prof|no|pp)\.|\b[A-Z]\.)\s*["'”’]?\s*$/i

function protectedSpans(text: string) {
  const spans: Fragment[] = []
  for (const match of text.matchAll(/https?:\/\/[^\s<]+|\$[^$\n]+\$|\\\([^\n]*?\\\)|“[^”]+”|"[^"\n]+"|‘[^’]+’|\d+(?:[,.]\d+)+/gu)) {
    spans.push({ start: match.index, end: match.index + match[0].length })
  }
  const stack: { close: string; index: number }[] = []
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}', '（': '）', '「': '」', '〈': '〉' }
  for (const { 0: bracket, index } of text.matchAll(/[()[\]{}（）「」〈〉]/gu)) {
    const close = pairs[bracket]
    if (close) stack.push({ close, index })
    else if (bracket === stack.at(-1)?.close) {
      const opening = stack.pop()!
      spans.push({ start: opening.index, end: index + 1 })
    }
  }
  return spans.sort((left, right) => left.start - right.start || right.end - left.end)
}

function sentenceRanges(text: string, safe: (index: number) => boolean, korean: boolean) {
  const boundaries = [0]
  const candidates = korean
    ? Array.from(text.matchAll(/[다요음함까죠][.!?。！？]+["'”’」]?(?=\s|$)/gu), match => match.index + match[0].length)
    : Array.from(sentences.segment(text), item => item.index + item.segment.trimEnd().length)
  const nextNonSpace = /\S/gu
  for (const index of candidates) {
    const previous = text.slice(Math.max(0, index - 24), index)
    nextNonSpace.lastIndex = index
    const next = nextNonSpace.exec(text)?.[0]
    if (!next || !safe(index) || abbreviations.test(previous) || (!korean && /^\p{Ll}/u.test(next))) continue
    boundaries.push(index)
  }
  return [...boundaries, text.length]
}

function lowerBound(size: number, at: (index: number) => number, value: number) {
  let lo = 0
  let hi = size
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (at(mid) < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function pack(text: string, options: Options = defaultSettings.shred) {
  const spans = protectedSpans(text)
  const dense = hasSimpleGraphemes(text)
  const positions: number[] = []
  if (!dense) {
    for (const item of graphemes.segment(text)) positions.push(item.index)
    positions.push(text.length)
  }
  const positionAt = (index: number) => dense ? index : positions[index]
  const startAt = (value: number) => dense ? value : lowerBound(positions.length, index => positions[index], value)
  const trim = (start: number, end: number): Fragment => {
    const value = text.slice(start, end)
    const content = value.trimStart()
    if (!content.length) return { start: end, end }
    const preferredStart = end - content.length
    const first = startAt(preferredStart)
    // A whitespace base and its combining mark form one grapheme.
    return { start: positionAt(first) === preferredStart ? preferredStart : positionAt(first - 1), end: positionAt(startAt(start + value.trimEnd().length)) }
  }
  const safePositions = new Set<number>()
  let spanIndex = 0
  let protectedUntil = 0
  const needsSafeLookup = !dense || spans.length > 0
  for (let i = 0; needsSafeLookup && i < (dense ? text.length + 1 : positions.length); i++) {
    const position = positionAt(i)
    while (spanIndex < spans.length && spans[spanIndex].start < position) {
      protectedUntil = Math.max(protectedUntil, spans[spanIndex++].end)
    }
    if (protectedUntil <= position) safePositions.add(position)
  }
  const safe = (index: number) => !needsSafeLookup || safePositions.has(index)
  const length = (start: number, end: number) => startAt(end) - startAt(start)
  const parts: (Fragment & { cut_before: boolean; cut_after: boolean; overflow: boolean })[] = []
  const emit = (range: Fragment, before = false, after = false) => {
    if (range.end > range.start) parts.push({ ...range, cut_before: before, cut_after: after, overflow: length(range.start, range.end) > options.hard_max })
  }
  const punctuation = /;\s|:\s|\s[—–]\s|,\s(?=which\b|where\b|while\b|whereas\b|but\b|and\b|because\b|although\b|so that\b)|,\s|(?:며|고|지만|는데|므로)\s/giu
  const punctuationBoundaries = Array.from(text.matchAll(punctuation), match => ({
    index: match.index + match[0].length,
    priority: match[0][0] === ';' ? 0 : match[0][0] === ':' ? 1 :
      match[0][1] === '—' || match[0][1] === '–' ? 2 : match[0][0] === ',' ?
        (/^\s*(?:which|where|while|whereas|but|and|because|although|so that)\b/i.test(text.slice(match.index + 1)) ? 3 : 4) : 5,
  }))
  const punctuationAt = (index: number) => punctuationBoundaries[index].index

  function split(range: Fragment) {
    const pending = [{ ...range, before: false, after: false }]
    while (pending.length) {
      const part = pending.pop()!
      const size = length(part.start, part.end)
      if (size <= options.keep_max) {
        emit(part, part.before, part.after)
        continue
      }
      const first = startAt(part.start)
      const last = startAt(part.end)
      const middle = first + Math.ceil(size > options.keep_max * 2 ? options.target : size / 2)
      const limit = Math.min(last - 1, first + options.hard_max)
      let bestPriority = Infinity
      let bestDistance = Infinity
      let boundary: number | undefined
      const lastCandidate = Math.min(limit, last - options.min)
      if (first + options.min <= lastCandidate) {
        const start = lowerBound(punctuationBoundaries.length, punctuationAt, positionAt(first + options.min))
        for (let i = start; i < punctuationBoundaries.length && punctuationAt(i) <= positionAt(lastCandidate); i++) {
          const { index, priority } = punctuationBoundaries[i]
          if (!safe(index) || priority > bestPriority) continue
          const distance = Math.abs(startAt(index) - middle)
          if (priority === bestPriority && distance >= bestDistance) continue
          boundary = index
          bestPriority = priority
          bestDistance = distance
        }
      }
      const center = Math.min(middle, limit)
      let fallback: number | undefined
      for (let distance = 0; boundary === undefined && (center - distance > first || center + distance <= limit); distance++) {
        for (const test of [center - distance, center + distance]) {
          if (test <= first || test > limit || !safe(positionAt(test))) continue
          const position = positionAt(test)
          fallback ??= position
          if (/\s/u.test(text[position] ?? '') && test - first >= options.min && last - test >= options.min) {
            boundary = position
            break
          }
        }
      }
      boundary ??= fallback
      // A protected span that starts this fragment can exceed the hard maximum.
      if (boundary === undefined) {
        let index = limit + 1
        while (index < last && !safe(positionAt(index))) index++
        boundary = positionAt(index)
      }
      if (boundary === part.end) {
        emit(part, part.before, part.after)
        continue
      }
      pending.push({ ...trim(boundary, part.end), before: true, after: part.after })
      pending.push({ ...trim(part.start, boundary), before: part.before, after: true })
    }
  }

  let hangul = 0
  let letters = 0
  if (dense) {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      if (code >= 0xac00) { hangul++; letters++ }
      else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) letters++
    }
  } else {
    hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0
    letters = text.match(/\p{L}/gu)?.length ?? 0
  }
  const boundaries = sentenceRanges(text, safe, hangul >= 0.3 * (letters || text.length))
  let buffer: Fragment | undefined
  for (let i = 1; i < boundaries.length; i++) {
    const part = trim(boundaries[i - 1], boundaries[i])
    if (part.end === part.start) continue
    if (length(part.start, part.end) > options.keep_max) {
      if (buffer && length(buffer.start, buffer.end) < options.min) {
        const merged = { start: buffer.start, end: part.end }
        buffer = undefined
        split(merged)
      } else {
        if (buffer) emit(buffer)
        buffer = undefined
        split(part)
      }
    } else if (buffer && length(buffer.start, part.end) <=
      (length(buffer.start, buffer.end) < options.min ? options.keep_max : options.target)) {
      buffer.end = part.end
    } else if (buffer && length(buffer.start, buffer.end) < options.min) {
      const merged = { start: buffer.start, end: part.end }
      buffer = undefined
      split(merged)
    } else {
      if (buffer) emit(buffer)
      buffer = part
    }
  }
  if (buffer) emit(buffer)
  const last = parts.at(-1)
  const penultimate = parts.at(-2)
  if (last && penultimate && length(last.start, last.end) < options.min && length(penultimate.start, last.end) <= options.keep_max) {
    penultimate.end = last.end
    penultimate.cut_after = last.cut_after
    parts.pop()
  }
  return parts
}
