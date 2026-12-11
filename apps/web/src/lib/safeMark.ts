export interface MarkSegment {
  text: string
  marked: boolean
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
}

function decodeBasicEntities(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|#39);/g, match => ENTITY_MAP[match] ?? match)
}

/**
 * Safely parses a search snippet so ONLY `<mark>...</mark>` pairs become highlighted segments.
 * Everything else (including any other HTML tags like `<script>` or `<img onerror=...>`)
 * is preserved strictly as plain text (rendered via React text nodes, never innerHTML).
 */
export function parseSafeMarkSnippet(snippet: string): MarkSegment[] {
  if (!snippet) return []
  const segments: MarkSegment[] = []
  const pattern = /<mark>([\s\S]*?)<\/mark>/gi
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(snippet)) !== null) {
    if (match.index > cursor) {
      const plain = decodeBasicEntities(snippet.slice(cursor, match.index))
      if (plain) segments.push({ text: plain, marked: false })
    }
    const inner = decodeBasicEntities(match[1])
    if (inner) segments.push({ text: inner, marked: true })
    cursor = match.index + match[0].length
  }

  if (cursor < snippet.length) {
    const tail = decodeBasicEntities(snippet.slice(cursor))
    if (tail) segments.push({ text: tail, marked: false })
  }

  return segments
}
