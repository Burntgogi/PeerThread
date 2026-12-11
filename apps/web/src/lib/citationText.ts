import type { PostMeta } from '@xpaper/shared'

type Citation = PostMeta['citations'][number]
interface Part { text: string; citation?: Citation }

export function splitCitationText(text: string, citations: Citation[]): Part[] {
  if (!citations.length) return [{ text }]
  const byLabel = new Map(citations.map(c => [c.label.toLowerCase(), c]))
  const parts: Part[] = []
  let offset = 0
  const link = (start: number, end: number, citation?: Citation) => {
    if (!citation) return
    if (start > offset) parts.push({ text: text.slice(offset, start) })
    parts.push({ text: text.slice(start, end), citation })
    offset = end
  }
  for (const match of text.matchAll(/\[([^\]\n]+)\]|\(([^()\n]+)\)/gu)) {
    if (match[1]) {
      link(match.index, match.index + match[0].length, byLabel.get(match[1].toLowerCase()))
    } else {
      for (const entry of match[2].matchAll(/[^;]+/gu)) {
        const value = entry[0].trim()
        const year = value.match(/\b(?:19|20)\d{2}[a-z]?\b/u)?.[0]
        const name = value.match(/^\p{L}[\p{L}'’\-]*/u)?.[0]
        if (!name || !year) continue
        const start = match.index + 1 + entry.index + entry[0].indexOf(value)
        link(start, start + value.length, byLabel.get((name + ' ' + year).toLowerCase()) ?? byLabel.get(value.toLowerCase()))
      }
    }
  }
  if (offset < text.length) parts.push({ text: text.slice(offset) })
  return parts
}
