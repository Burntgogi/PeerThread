import { test, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { database } from '../src/db/store.ts'
import { referenceRoutes } from '../src/routes/references.ts'

test('keeps saved references accessible when a new extraction replaces the references', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-refs-'))
  const db = database(dir)
  try {
    db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at) VALUES(?,'Paper','ready',0,?)").run('a'.repeat(64), new Date().toISOString())
    db.prepare("INSERT INTO refs(paper_id,label,text) VALUES(1,'1','First work'),(1,'2','Second work')").run()
    const app = new Hono()
    referenceRoutes(app, db)
    const save = (saved: boolean) => app.request('/api/papers/1/reading-list', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'First work', saved }),
    })
    expect((await save(true)).status).toBe(204)
    expect((await save(true)).status).toBe(204)
    expect((await (await app.request('/api/reading-list')).json()).items)
      .toEqual([{ id: 1, paper_id: 1, title: 'Paper', text: 'First work' }])
    db.prepare("DELETE FROM refs WHERE label='1'").run()
    const list = await (await app.request('/api/papers/1/refs?saved=true')).json()
    expect(list.items).toEqual([{ text: 'First work', label: null, saved: true }])
    expect((await save(false)).status).toBe(204)
    expect((await (await app.request('/api/papers/1/refs?saved=true')).json()).items).toHaveLength(0)
    const candidate = db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,doi) VALUES(?,?,'ready',0,?,?)")
    candidate.run('b'.repeat(64), 'Research article revised version', new Date().toISOString(), 'https://doi.org/10.1234/THING')
    candidate.run('c'.repeat(64), 'Research article archive version', new Date().toISOString(), '10.1234/thing')
    db.prepare("INSERT INTO refs(paper_id,label,text) VALUES(1,'3','Published article. https://doi.org/10.1234/thing.')").run()
    const linked = await (await app.request('/api/papers/1/refs')).json()
    expect(linked.items.find((item: { label: string }) => item.label === '3').library_matches).toMatchObject([
      { id: 2, matched_by: 'doi' }, { id: 3, matched_by: 'doi' },
    ])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
