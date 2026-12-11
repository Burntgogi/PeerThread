export interface QuoteAnchor {
  exact: string
  prefix: string
  suffix: string
  page: number | null
}

interface Passage { seq: number; text: string; page: number | null }
interface Span { end: number; seq: number; text: string }
interface PageText { text: string; spans: Span[] }
const compact = (text: string) => text.normalize('NFC').replace(/\s/gu, '')

// The PDF page is stable across analyses of the same file. Ignore whitespace changes
// and search across post boundaries, since a sentence can split or merge on reanalysis.
export class QuoteIndex {
  private pages = new Map<number | null, PageText>()
  private positions = new Map<number, number>()

  constructor(passages: Passage[]) {
    for (const passage of passages) {
      const page = this.pages.get(passage.page) ?? { text: '', spans: [] }
      page.text += compact(passage.text)
      this.positions.set(passage.seq, page.spans.length)
      page.spans.push({ end: page.text.length, seq: passage.seq, text: passage.text })
      this.pages.set(passage.page, page)
    }
  }

  anchor(passage: Passage): QuoteAnchor {
    const page = this.pages.get(passage.page)!
    const pos = this.positions.get(passage.seq)!
    let prefix = ''
    let suffix = ''
    for (let i = pos - 1; i >= 0 && prefix.length < 48; i--) prefix = (page.spans[i].text + ' ' + prefix).slice(-48)
    for (let i = pos + 1; i < page.spans.length && suffix.length < 48; i++) suffix = (suffix + ' ' + page.spans[i].text).slice(0, 48)
    return { exact: passage.text, page: passage.page, prefix, suffix }
  }

  locate(anchor: QuoteAnchor): { first: number; last: number } | undefined {
    const page = this.pages.get(anchor.page)
    const quote = compact(anchor.exact)
    if (!page || !quote) return
    const prefix = compact(anchor.prefix)
    const suffix = compact(anchor.suffix)
    let best = -1
    let position: number | undefined
    for (let at = page.text.indexOf(quote); at >= 0; at = page.text.indexOf(quote, at + 1)) {
      let before = 0
      let after = 0
      while (before < prefix.length && page.text[at - before - 1] === prefix.at(-before - 1)) before++
      while (after < suffix.length && page.text[at + quote.length + after] === suffix[after]) after++
      const score = before + after
      if (score > best) { best = score; position = at }
      else if (score === best) position = undefined
    }
    if (position === undefined) return
    const first = page.spans.find(span => span.end > position)!.seq
    const end = position + quote.length
    const last = page.spans.find(span => span.end >= end)!.seq
    return { first, last }
  }
}
