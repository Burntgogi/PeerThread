import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { shred } from '@xpaper/shredder'
import { createApp, port } from '../../apps/server/src/app.ts'
import { extractPdf } from '../../apps/server/src/ingest/pdf.ts'

type Sample = {
  name: string; source: string; fixture?: string; sample?: string; sha256: string
  cards: number; lang: 'ko' | 'en'; kind: string; abstractSha256: string | null; timelineSha256: string
}

const args = process.argv.slice(2)
if (args.length && (args[0] !== '--full' || args.length !== 2)) throw new Error('Usage: npm run test:pdf-corpus -- [--full <pdf-folder>]')
const full = args[1] ? resolve(args[1]) : null
const root = new URL('../../', import.meta.url)
const entries: Sample[] = JSON.parse(await readFile(new URL('./pdf-corpus.json', import.meta.url), 'utf8'))
const samples = full ? entries : entries.filter(entry => entry.fixture)
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const abstractDigest = (value: string | null) => value === null ? null : sha(value.normalize('NFKC').replace(/\s+/gu, ' ').trim())

const files = samples.map(sample => {
  const path = sample.fixture ? new URL(sample.fixture, root)
    : full && existsSync(join(full, sample.name)) ? join(full, sample.name)
    : sample.sample ? new URL(sample.sample, root) : join(full!, sample.name)
  if (!existsSync(path)) throw new Error(`Missing ${sample.name}. Place the audited PDF in ${full}. Source: ${sample.source}`)
  return { sample, path }
})

const dir = await mkdtemp(join(tmpdir(), 'xpaper-pdf-corpus-'))
const { app, db, close } = createApp({ dataDir: dir })
const request = async (path: string, status = 200, body?: FormData | object, method = body ? 'POST' : 'GET') => {
  const response = await app.request(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { host: `127.0.0.1:${port}`, 'x-xpaper-csrf': '1', ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  })
  const json = await response.json()
  assert.equal(response.status, status, `${path}: ${JSON.stringify(json.error ?? {})}`)
  return json
}

try {
  for (const { sample, path } of files) {
    const { name } = sample
    const bytes = await readFile(path)
    assert.equal(sha(bytes), sample.sha256, `${name}: PDF revision`)
    const { posts, sections, refs } = shred(await extractPdf(typeof path === 'string' ? path : fileURLToPath(path)))
    assert.equal(sha(JSON.stringify({ posts, sections, refs })), sample.timelineSha256, `${name}: parser timeline`)

    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), name)
    const { paper: { id } } = await request('/api/papers', 202, form)
    const base = '/api/papers/' + id
    let paper = await request(base)
    const deadline = Date.now() + 48_000
    while (paper.status === 'ingesting' && Date.now() < deadline) {
      await pause(100)
      paper = await request(base)
    }
    assert.equal(paper.status, 'ready', name)
    assert.equal(paper.lang, sample.lang, name)
    assert.equal(paper.post_count, sample.cards, name)
    const brief = await request(base + '/brief')
    assert.equal(brief.abstract_kind, sample.kind, name)
    assert.equal(abstractDigest(brief.abstract), sample.abstractSha256, `${name}: abstract text`)
    assert.equal(brief.abstract_recovery, null, name)
    const batch = await request(base + '/reveal', 200, { revision: paper.revision, after_seq: 0 })
    const excerpt = batch.posts.find((post: { kind: string }) => post.kind === 'text')
    assert.ok(excerpt, `${name}: excerpt`)
    await request(`/api/posts/${excerpt.id}/like`, 200, { note: '회귀 검증 메모' }, 'PUT')
    await request(base + '/progress', 200, {
      revision: paper.revision, read_seq: excerpt.seq, position: { seq: excerpt.seq, observed_at: Date.now() },
    }, 'PUT')

    const state = () => [
      db.prepare('SELECT revision,read_seq,resume_seq,revealed_seq,finished_at,extraction FROM papers WHERE id=?').get(id),
      ...['posts', 'sections', 'refs', 'paper_batches', 'detached_records'].map(table => db.prepare(`SELECT * FROM ${table} WHERE paper_id=?`).all(id)),
      db.prepare('SELECT l.* FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.paper_id=?').all(id),
    ]
    const before = state()
    db.prepare('UPDATE papers SET abstract=NULL,abstract_kind=NULL WHERE id=?').run(id)
    const legacy = await request(base + '/brief')
    assert.equal(legacy.abstract_recovery, 'available', name)
    if (name === '2611.27973v1.pdf') assert.equal(abstractDigest(legacy.abstract), sample.abstractSha256, `${name}: legacy reconstruction`)
    if (name.startsWith('4-')) {
      assert.equal(legacy.abstract_kind, 'legacy', name)
      assert.doesNotMatch(legacy.abstract, /(?:^|\n)핵심어\s/u, `${name}: legacy keywords`)
    }
    const recovered = await request(base + '/brief/abstract', 200, { revision: paper.revision })
    assert.deepEqual(recovered, { abstract: brief.abstract, abstract_kind: brief.abstract_kind }, name)
    assert.deepEqual(state(), before, `${name}: archive state`)
    assert.deepEqual(await request(base + '/brief'), brief, name)
    console.log(`${name}: ${sample.kind}, ${sample.cards} cards, recovery passed`)
  }
  console.log(`${samples.length} PDFs passed`)
} finally {
  close()
  await rm(dir, { recursive: true, force: true })
}
