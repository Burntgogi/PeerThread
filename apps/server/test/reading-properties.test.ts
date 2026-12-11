import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createApp, port } from '../src/app.ts'

test('generated reveal, retry, progress and pagination preserve the archive state rules', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-reading-properties-'))
  const instance = createApp({ dataDir: dir })
  const origin = `http://127.0.0.1:${port}`
  async function request(path: string, status: number, method = 'GET', body?: object) {
    const response = await instance.app.request(origin + '/api/' + path, { method,
      headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'x-xpaper-csrf': '1' },
      body: body && JSON.stringify(body) })
    const payload = await response.json()
    expect(response.status, `${method} ${path}: ${JSON.stringify(payload.error)}`).toBe(status)
    return payload
  }

  let rng = 0x1f49bc
  const next = (max: number) => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
    return rng % max
  }
  try {
    const now = '2026-12-01T00:00:00.000Z'
    const ids: number[] = []
    const db = instance.db
    db.transaction(() => {
      const insert = db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,revision,page_count,post_count) VALUES(?,?,'ready',0,?,2,1,?)")
      const section = db.prepare("INSERT INTO sections(paper_id,ord,level,title,kind,first_seq,last_seq) VALUES(?,0,1,'Results','body',1,?)")
      const post = db.prepare("INSERT INTO posts(paper_id,seq,section_id,thread_id,thread_pos,thread_len,author_type,kind,status,text,source,created_at) VALUES(?,?,?,?,1,1,'paper',?,'done',?,'{\"page\":1,\"bbox\":null}',?)")
      for (let i = 1; i <= 7; i++) {
        const count = 14 + next(35)
        const id = Number(insert.run(i.toString(16).padStart(64, '0'), 'Same title', now, count).lastInsertRowid)
        ids.push(id)
        const sectionId = section.run(id, count).lastInsertRowid
        for (let seq = 1; seq <= count; seq++) post.run(id, seq, sectionId, seq, seq % 7 === 0 ? 'heading' : 'text', 'Source ' + seq, now)
      }
    })()

    let cursor: string | null = null
    const ordered: number[] = []
    do {
      const page = await request('papers?sort=title&limit=2' + (cursor ? '&cursor=' + cursor : ''), 200)
      ordered.push(...page.items.map((p: { id: number }) => p.id))
      cursor = page.next_cursor
    } while (cursor && ordered.length <= ids.length)
    expect(ordered).toEqual(ids)

    let batches = 0
    for (const id of ids) {
      const base = 'papers/' + id
      const initial = await request(base, 200)
      let opened = 0, read = 0, stamp = 0, resume = 0
      while (opened < initial.post_count) {
        const previous = opened
        const params = { revision: 2, after_seq: previous, count: 5 + next(12) }
        const part = await request(base + '/reveal', 200, 'POST', params)
        opened = part.revealed_seq
        expect(opened).toBeGreaterThan(previous)
        expect(opened).toBeLessThanOrEqual(initial.post_count)
        expect(part.posts.map((p: {seq: number}) => p.seq)).toEqual(Array.from({ length: opened - previous }, (_, i) => previous + i + 1))
        expect((await request(base + '/reveal', 200, 'POST', { ...params, count: 100 })).batch).toEqual(part.batch)
        batches++
        expect((await request(base + '/progress', 200, 'PUT', { revision: 2, read_seq: opened + 20 })).read_seq).toBe(opened)
        read = opened
        for (const observed_at of [stamp + 2, stamp + 1]) {
          const seq = 1 + next(read)
          await request(base + '/progress', 200, 'PUT', { revision: 2, read_seq: next(read), position: { seq, observed_at } })
          if (observed_at > stamp) { stamp = observed_at; resume = seq }
        }
        expect(await request(base, 200)).toMatchObject({ read_seq: read, revealed_seq: opened, resume: { seq: resume } })
      }
      expect((await request(base + '/reveal', 200, 'POST', { revision: 2, after_seq: opened })).batch).toBeNull()
    }
    expect((await request('stats/today', 200)).batches).toBe(batches)
    expect(db.pragma('foreign_key_check')).toEqual([])
  } finally {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
