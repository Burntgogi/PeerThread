import type { Hono } from 'hono'
import { SaxesParser } from 'saxes'
import { BibliographicRecord, routes } from '@xpaper/shared'
import { endpoint, Fault, invalid } from '../http.ts'

export const doiPattern = /10\.\d{4,9}\/[-._;()/:+a-z0-9]+/iu
export const arxivPattern = /(?:\d{4}\.\d{4,5}|[a-z][a-z\d.-]*\/\d{7})(?:v[1-9]\d*)?/iu

export function bibliographicId(input: string) {
  let identifier = input.trim()
  const link = URL.parse(identifier)
  if (link?.protocol === 'https:' || link?.protocol === 'http:') {
    if (link.username || link.password || link.port) return null
    try {
      if (['doi.org', 'dx.doi.org'].includes(link.hostname)) identifier = decodeURIComponent(link.pathname.slice(1))
      else if (link.hostname === 'arxiv.org' && /^\/(?:abs|pdf)\//u.test(link.pathname))
        identifier = decodeURIComponent(link.pathname.replace(/^\/(?:abs|pdf)\//u, '').replace(/\.pdf$/iu, ''))
      else return null
    } catch { return null }
  }
  identifier = identifier.replace(/^(?:doi|arxiv):\s*/iu, '').toLowerCase()
  if (/^10\.\d{4,9}\/[^\s\p{Cc}\p{Cf}]+$/iu.test(identifier) && identifier.length <= 480) return { type: 'doi', id: identifier } as const
  if (identifier.match(arxivPattern)?.[0] === identifier && identifier.length <= 40) return { type: 'arxiv', id: identifier } as const
  return null
}

const clean = (value: unknown, max = 500) => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, max) : ''
const yearOf = (input: unknown) => typeof input === 'number' && Number.isInteger(input) && input >= 1000 && input <= 9999 ? input : null

function fromCrossref(body: string, id: string) {
  const work = JSON.parse(body).message
  if (!work || bibliographicId(clean(work.DOI))?.id !== id) return null
  const people: Array<{ name?: unknown; given?: unknown; family?: unknown }> = Array.isArray(work.author) ? work.author : []
  const authors = people.map(person => clean(person?.name || [clean(person?.given), clean(person?.family)].filter(Boolean).join(' '), 200))
    .filter(Boolean).slice(0, 100)
  return BibliographicRecord.parse({
    source: 'crossref', title: clean(work.title?.[0]), authors,
    year: yearOf(work.published?.['date-parts']?.[0]?.[0] ?? work.issued?.['date-parts']?.[0]?.[0]),
    venue: clean(work['container-title']?.[0]) || null, doi: clean(work.DOI), arxiv_id: null,
  })
}

function fromArxiv(body: string, id: string) {
  const parser = new SaxesParser()
  const path: string[] = []
  const authors: string[] = []
  const fields = new Map<string, string>()
  const collect = new Set(['entry/id', 'entry/title', 'entry/published', 'entry/arxiv:doi', 'entry/arxiv:journal_ref', 'entry/author/name'])
  let value = ''
  const key = () => path.slice(1).join('/')
  parser.on('doctype', () => { throw new Error('Unexpected declaration in Atom response') })
  parser.on('opentag', tag => {
    path.push(tag.name)
    if (collect.has(key())) value = ''
  })
  parser.on('text', text => { if (collect.has(key())) value += text })
  parser.on('cdata', text => { if (collect.has(key())) value += text })
  parser.on('closetag', () => {
    const field = key()
    if (field === 'entry/author/name') {
      const name = clean(value, 200)
      if (name && authors.length < 100) authors.push(name)
    } else if (collect.has(field)) fields.set(field, clean(value))
    path.pop()
  })
  parser.write(body).close()
  const result = bibliographicId(fields.get('entry/id') ?? '')
  const unversioned = (value: string) => value.replace(/v\d+$/iu, '')
  if (result?.type !== 'arxiv' || (/v\d+$/u.test(id) ? result.id !== id : unversioned(result.id) !== id)) return null
  const doi = bibliographicId(fields.get('entry/arxiv:doi') ?? '')
  return BibliographicRecord.parse({
    source: 'arxiv', title: fields.get('entry/title'), authors,
    year: yearOf(Number(fields.get('entry/published')?.slice(0, 4))),
    venue: fields.get('entry/arxiv:journal_ref') || null, doi: doi?.type === 'doi' ? doi.id : null, arxiv_id: result.id,
  })
}

function fromArxivPage(html: string, id: string) {
  const head = html.match(/<head(?:\s[^>]*)?>([\s\S]*?)<\/head>/iu)?.[1]
  if (!head) return null
  const version = head.match(/<title>\[([^\]]+)\]/iu)?.[1]?.toLowerCase()
  const allowed = new Set(['citation_arxiv_id', 'citation_title', 'citation_author', 'citation_date', 'citation_doi', 'citation_journal_title'])
  const fields = new Map<string, string>()
  const authors: string[] = []
  for (const [tag] of head.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/giu)) {
    const name = tag.match(/\bname\s*=\s*["'](citation_[a-z_]+)["']/iu)?.[1]
    if (!name || !allowed.has(name)) continue
    const parser = new SaxesParser()
    parser.on('opentag', item => {
      const { content } = item.attributes
      if (!content) return
      if (name === 'citation_author') {
        const [family, given] = content.split(', ', 2)
        const author = clean(given ? given + ' ' + family : family, 200)
        if (author && authors.length < 100) authors.push(author)
      } else fields.set(name, clean(content))
    })
    parser.write(tag.replace(/\s*\/?>$/u, '/>')).close()
  }
  const base = id.replace(/v\d+$/iu, '')
  const found = fields.get('citation_arxiv_id')?.toLowerCase()
  if (found !== base || (id !== base && version !== id)) return null
  const doi = bibliographicId(fields.get('citation_doi') ?? '')
  return BibliographicRecord.parse({
    source: 'arxiv', title: fields.get('citation_title'), authors,
    year: yearOf(Number(fields.get('citation_date')?.slice(0, 4))),
    venue: fields.get('citation_journal_title') || null, doi: doi?.type === 'doi' ? doi.id : null, arxiv_id: id,
  })
}

async function readResponse(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty metadata response')
  const decoder = new TextDecoder()
  let size = 0
  let result = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 512 * 1024) {
        await reader.cancel()
        throw new Error('Metadata response too large')
      }
      result += decoder.decode(value, { stream: true })
    }
  } finally { reader.releaseLock() }
  return result + decoder.decode()
}

const metadataHeaders = (accept: string) => ({ 'User-Agent': 'X_paper/1.0', Accept: accept })

async function fetchMetadata(url: URL, accept: string, signal: AbortSignal, arxivFallback = false) {
  const response = await fetch(url, {
    signal: AbortSignal.any([AbortSignal.timeout(8000), signal]), redirect: 'error', headers: metadataHeaders(accept),
  })
  if (response.ok) return readResponse(response)
  await response.body?.cancel()
  if (response.status === 404) throw new Fault(404, 'bibliography_missing', '등록된 서지 정보를 찾지 못했습니다.')
  if (response.status === 429) throw new Fault(429, 'lookup_busy', '서지 제공처가 요청을 제한했습니다. 잠시 후 다시 시도해 주세요.')
  if (arxivFallback && (response.status === 403 || response.status >= 500)) return null
  throw new Error('Metadata request failed')
}

export function bibliographyRoutes(app: Hono) {
  const lastStart = new Map<string, number>()
  const inProgress = new Set<string>()
  const results = new Map<string, { data: BibliographicRecord; expires: number }>()
  app.post(routes.lookupBibliography.path, endpoint('lookupBibliography', async ({ body }, c) => {
    const item = bibliographicId(body.identifier)
    if (!item) invalid('DOI 또는 arXiv ID나 해당 문헌 주소를 입력해 주세요.')
    const key = item.type + ':' + item.id
    const cached = results.get(key)
    if (cached && cached.expires > Date.now()) return cached.data
    const delay = item.type === 'arxiv' ? 3000 : 250
    if (inProgress.has(item.type) || Date.now() - (lastStart.get(item.type) ?? 0) < delay)
      throw new Fault(429, 'lookup_busy', '잠시 후 서지 조회를 다시 시도해 주세요.')
    lastStart.set(item.type, Date.now())
    inProgress.add(item.type)
    try {
      const url = item.type === 'doi'
        ? new URL('https://api.crossref.org/works/' + encodeURIComponent(item.id))
        : new URL('https://export.arxiv.org/api/query?' + new URLSearchParams({ id_list: item.id, max_results: '1' }))
      const contact = process.env.XPAPER_METADATA_CONTACT
      if (contact && item.type === 'doi') url.searchParams.set('mailto', contact)
      const signal = c.req.raw.signal
      const content = await fetchMetadata(url, item.type === 'doi' ? 'application/json' : 'application/atom+xml', signal, item.type === 'arxiv')
      let record
      if (content === null) {
        const path = item.id.split('/').map(encodeURIComponent).join('/')
        const page = await fetchMetadata(new URL('https://arxiv.org/abs/' + path), 'text/html', signal)
        record = fromArxivPage(page!, item.id)
      } else record = item.type === 'doi' ? fromCrossref(content, item.id) : fromArxiv(content, item.id)
      if (!record) throw new Fault(404, 'bibliography_missing', '해당 식별자의 서지 정보를 찾지 못했습니다.')
      if (results.size >= 64) results.delete(results.keys().next().value!)
      results.set(key, { data: record, expires: Date.now() + 15 * 60_000 })
      return record
    } catch (error) {
      if (error instanceof Fault && error.status === 404 && item.type === 'doi') {
        throw new Fault(404, 'crossref_missing', 'Crossref에서 이 DOI의 서지 정보를 찾지 못했습니다. DOI 링크에서 확인한 뒤 직접 입력해 주세요.', { doi: item.id })
      }
      if (error instanceof Fault) throw error
      throw new Fault(500, 'bibliography_unavailable', '서지 제공처에 연결할 수 없습니다. 잠시 후 다시 시도하거나 직접 입력해 주세요.')
    } finally { inProgress.delete(item.type) }
  }))
}
