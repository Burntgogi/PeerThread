import { type Post, type Section } from '@xpaper/shared'

/**
 * Matches standalone numeric / unit / axis-tick / symbol-only fragments that
 * leak out of PDF charts/tables/equations (e.g., "150", "60.07", "×4.5",
 * "144.0 G", "1.05 GB", "4.5 KB", "80.1 MB", "25.0 M", "41.39 (21.5 tok/s)").
 */
const KNOWN_UNIT_TOKEN_PATTERN =
  /^(?:tok|tokens|tok\/s|tokens\/s|t\/s|gflops|tflops|mflops|flops|gb\/s|mb\/s|kb\/s|tb|gb|mb|kb|ms|ns|us|μs|µs|ghz|mhz|khz|hz|px|pt|mm|cm|km|kg|mw|kw|db|bps|ppl|sec|min|[bkmgtwsxv])$/i

const NUMBER_TOKEN_PATTERN = /[+-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?/g

// Punctuation, math operators, box/bracket glyphs, control chars, whitespace
const SYMBOL_AND_PUNCT_PATTERN =
  /[\s\p{P}\p{S}\p{C}×÷±≤≥≈≠∞∑∏∫√∈∉⊂⊃∪∩→←↔↑↓⎡⎤⎣⎦⎧⎫⎩⎭⎪∣·•–—−]+/gu

/**
 * Returns true if text consists strictly of numbers, units, and/or isolated math/punctuation symbols
 * (no real prose words).
 */
export function isNumericOrUnitFragment(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true

  // Must contain at least one digit OR be purely symbols/control chars
  const withoutNumbers = trimmed.replace(NUMBER_TOKEN_PATTERN, ' ')
  const hasDigit = withoutNumbers !== trimmed

  if (!hasDigit) {
    // Pure punctuation / math glyph / control characters (e.g. "", "", "×", "\u0002 ∈")
    const stripped = trimmed.replace(SYMBOL_AND_PUNCT_PATTERN, '')
    return stripped.length === 0
  }

  // Split remaining text into word tokens; every remaining token must be a known measurement unit
  const tokens = withoutNumbers
    .replace(SYMBOL_AND_PUNCT_PATTERN, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  if (tokens.length === 0) return true

  return tokens.every(tok => KNOWN_UNIT_TOKEN_PATTERN.test(tok))
}

// Keep semantic post kinds and references, including single-number citations.
export function isNoiseFragmentPost(post: Post): boolean {
  if (post.author_type !== 'paper' || post.kind !== 'text') return false
  if (post.liked || post.reply_count || post.meta.citations.length ||
      post.meta.footnotes.length || post.meta.media_refs?.length) return false
  return isBogusSectionTitle(post.text)
}

export type GroupedFeedEntry =
  | {
      kind: 'post'
      key: string
      post: Post
      showThreadLineUp: boolean
      showThreadLineDown: boolean
    }
  | {
      kind: 'fragments'
      key: string
      posts: Post[]
      firstSeq: number
      lastSeq: number
    }

/**
 * Collapses consecutive noise fragment posts within a single batch into compact
 * expandable "데이터 조각 N개" rows (presentation-only, original post order preserved).
 */
export function groupTimelineBatchPosts(posts: Post[]): GroupedFeedEntry[] {
  const entries: GroupedFeedEntry[] = []
  let buffer: Post[] = []

  const flushBuffer = () => {
    if (buffer.length === 0) return
    const first = buffer[0]
    const last = buffer[buffer.length - 1]
    const firstSeq = first.author_type === 'paper' ? first.seq : first.id
    const lastSeq = last.author_type === 'paper' ? last.seq : last.id
    entries.push({
      kind: 'fragments',
      key: `frag-${first.id}-${last.id}`,
      posts: buffer,
      firstSeq,
      lastSeq,
    })
    buffer = []
  }

  for (let i = 0; i < posts.length; i++) {
    const post = posts[i]
    if (isNoiseFragmentPost(post)) {
      buffer.push(post)
      continue
    }

    flushBuffer()

    // Determine thread lines only against adjacent non-noise posts in this batch
    const prevEntry = entries[entries.length - 1]
    const prevPost = prevEntry?.kind === 'post' ? prevEntry.post : undefined
    let nextNonNoise: Post | undefined
    for (let j = i + 1; j < posts.length; j++) {
      if (!isNoiseFragmentPost(posts[j])) {
        nextNonNoise = posts[j]
        break
      }
      // If there is a noise group between them, don't draw a broken thread line across it
      break
    }

    const showThreadLineUp =
      post.author_type === 'paper' &&
      prevPost?.author_type === 'paper' &&
      prevPost.thread.id === post.thread.id
    const showThreadLineDown =
      post.author_type === 'paper' &&
      nextNonNoise?.author_type === 'paper' &&
      nextNonNoise.thread.id === post.thread.id

    entries.push({
      kind: 'post',
      key: `post-${post.id}`,
      post,
      showThreadLineUp,
      showThreadLineDown,
    })
  }

  flushBuffer()
  return entries
}

/**
 * Detects bogus outline section titles extracted from chart/table measurements
 * (e.g. "144.0 G", "32.0 G", "1.05 GB", "4.5 KB", "80.1 MB", "150").
 */
export function isBogusSectionTitle(title: string): boolean {
  const trimmed = title.trim()
  if (!trimmed) return true
  if (/^[\[(]\s*\d+[\d\s,;–—-]*[\])]\.?$/.test(trimmed)) return false
  return isNumericOrUnitFragment(trimmed)
}

export interface FilteredOutline {
  sections: Section[]
  hiddenCount: number
}

/**
 * Filters out obviously bogus measurement/fragment sections client-side and
 * merges their seq spans & post counts into the preceding valid section so the
 * outline remains continuous and readable.
 */
export function filterOutlineSections(sections: Section[]): FilteredOutline {
  if (sections.length === 0) return { sections: [], hiddenCount: 0 }

  const result: Section[] = []
  let hiddenCount = 0

  for (const sec of sections) {
    if (isBogusSectionTitle(sec.title)) {
      hiddenCount += 1
      const prev = result[result.length - 1]
      if (prev) {
        result[result.length - 1] = {
          ...prev,
          last_seq: Math.max(prev.last_seq, sec.last_seq),
          post_count: prev.post_count + sec.post_count,
        }
      }
      continue
    }

    result.push({ ...sec })
  }

  // Fallback: if every single section looked bogus, return originals so outline isn't empty
  if (result.length === 0 && sections.length > 0) {
    return { sections, hiddenCount: 0 }
  }

  return { sections: result, hiddenCount }
}
