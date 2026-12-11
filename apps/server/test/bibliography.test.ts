import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { bibliographyRoutes } from '../src/routes/bibliography.ts'
import { Fault } from '../src/http.ts'

test('looks up fixed providers by identifier and preserves arXiv versions', async () => {
  const app = new Hono()
  app.onError((error, c) => error instanceof Fault ? c.json({ error: error.code }, { status: 400 }) : c.json({ error: 'internal' }, 500))
  bibliographyRoutes(app)
  const fetchMetadata = vi.fn(async (url: URL) => {
    if (url.hostname === 'api.crossref.org') return Response.json({ message: { DOI: '10.1234/Some.Work',
      title: ['A Study'], 'container-title': ['A Journal'], author: [{ given: 'J.', family: 'Kim' }],
      published: { 'date-parts': [[2020, 5]] } } })
    return new Response(`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><entry>
      <id>http://arxiv.org/abs/2411.00001v2</id><published>2024-11-01</published>
      <title>Research &amp; review</title><author><name>A. Researcher</name></author><arxiv:doi>10.1234/some.work</arxiv:doi>
      </entry></feed>`)
  })
  vi.stubGlobal('fetch', fetchMetadata)
  try {
    const lookup = (identifier: string) => app.request('/api/bibliography/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier }),
    })
    expect((await lookup('https://example.org/10.1234/some.work')).status).toBe(400)
    expect(fetchMetadata).not.toHaveBeenCalled()
    const doi = await lookup('https://doi.org/10.1234/Some.Work')
    expect(await doi.json()).toMatchObject({ source: 'crossref', title: 'A Study', authors: ['J. Kim'], year: 2020 })
    expect(fetchMetadata.mock.calls[0][0].hostname).toBe('api.crossref.org')
    const arxiv = await lookup('2411.00001v2')
    expect(await arxiv.json()).toMatchObject({ source: 'arxiv', title: 'Research & review',
      authors: ['A. Researcher'], arxiv_id: '2411.00001v2', doi: '10.1234/some.work' })
    expect(fetchMetadata.mock.calls[1][0].searchParams.get('id_list')).toBe('2411.00001v2')
    expect((await lookup('arXiv:2411.00001v2')).status).toBe(200)
    expect(fetchMetadata).toHaveBeenCalledTimes(2)
  } finally { vi.unstubAllGlobals() }
})

test('uses the official arXiv abstract page when its Atom endpoint is unavailable', async () => {
  const app = new Hono()
  bibliographyRoutes(app)
  const upstream = vi.fn(async (url: URL) => url.hostname === 'export.arxiv.org'
    ? new Response(null, { status: 403 })
    : new Response(`<!doctype html><html><head><title>[1706.03762v1] A &amp; B</title>
      <meta name="citation_arxiv_id" content="1706.03762" />
      <meta name="citation_title" content="A &amp; B" />
      <meta name="citation_author" content="Kim, Ji" />
      <meta name="citation_date" content="2017/06/12" />
      </head><body>abstract</body></html>`))
  vi.stubGlobal('fetch', upstream)
  try {
    const response = await app.request('/api/bibliography/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '1706.03762v1' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ source: 'arxiv', title: 'A & B', authors: ['Ji Kim'], year: 2017, arxiv_id: '1706.03762v1' })
    expect(upstream.mock.calls.map(([url]) => url.hostname)).toEqual(['export.arxiv.org', 'arxiv.org'])
  } finally { vi.unstubAllGlobals() }
})

test('reports which provider missed a DOI without treating arXiv and rate limits as DOI misses', async () => {
  const lookup = (identifier: string) => {
    const app = new Hono()
    app.onError(error => {
      if (!(error instanceof Fault)) throw error
      return Response.json({ code: error.code, message: error.message, details: error.details }, { status: error.status })
    })
    bibliographyRoutes(app)
    return app.request('/api/bibliography/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier }),
    })
  }
  const fetchMetadata = vi.fn(async () => new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetchMetadata)
  try {
    const doi = '10.22174/jcr.2025.62.3.93'
    const missing = await lookup('https://doi.org/' + doi)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ code: 'crossref_missing', message: expect.stringContaining('Crossref'), details: { doi } })
    const arxiv = await lookup('1706.03762')
    expect(arxiv.status).toBe(404)
    expect(await arxiv.json()).toMatchObject({ code: 'bibliography_missing', details: {} })
    fetchMetadata.mockResolvedValueOnce(new Response(null, { status: 429 }))
    const restricted = await lookup(doi)
    expect(restricted.status).toBe(429)
    expect(await restricted.json()).toMatchObject({ code: 'lookup_busy', details: {} })
  } finally { vi.unstubAllGlobals() }
})
