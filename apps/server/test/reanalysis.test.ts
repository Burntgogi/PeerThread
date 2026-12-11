import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { createRound2Client } from '@xpaper/shared'
import { createApp } from '../src/app.ts'
import { initialMigration, round2Migration } from '../src/db/migration.ts'
import { QuoteIndex } from '../src/ingest/anchors.ts'

test('uses page and neighboring text to disambiguate a quote across changed post boundaries', () => {
  const old = [
    { page: 1, seq: 1, text: 'First.' }, { page: 1, seq: 2, text: 'Same quote.' },
    { page: 1, seq: 3, text: 'Second.' }, { page: 1, seq: 4, text: 'Same quote.' },
  ]
  const index = new QuoteIndex(old)
  const current = new QuoteIndex([
    { page: 1, seq: 1, text: 'First. Same' }, { page: 1, seq: 2, text: 'quote. Second.' },
    { page: 1, seq: 3, text: 'Same quote.' }, { page: 2, seq: 4, text: 'Same quote.' },
  ])
  expect(current.locate(index.anchor(old[1]))).toEqual({ first: 1, last: 2 })
  expect(current.locate(index.anchor(old[3]))).toEqual({ first: 3, last: 3 })
  expect(current.locate({ ...index.anchor(old[3]), prefix: '', suffix: '' })).toBeUndefined()
})

test('reanalysis preserves annotations, archives lost passages and rolls back on failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-reanalysis-'))
  // Exercise the schema upgrade used by libraries created before annotation anchors.
  const legacy = new Database(join(dir, 'xpaper.db'))
  legacy.exec(initialMigration)
  legacy.exec(round2Migration)
  legacy.pragma('user_version = 2')
  legacy.close()
  const instance = createApp({ dataDir: dir })
  const base = 'http://127.0.0.1:8787'
  const api = createRound2Client(base, (url, init) => {
    const headers = new Headers(init?.headers)
    headers.set('host', '127.0.0.1:8787')
    return Promise.resolve(instance.app.request(String(url), { ...init, headers }))
  })
  try {
    const bytes = readFileSync(new URL('./fixtures/1706.03762.pdf', import.meta.url))
    const upload = await api.request('uploadPaper', { body: { file: new File([bytes], 'paper.pdf') } })
    const params = { id: String(upload.data.paper.id) }
    const settle = async () => {
      for (let i = 0; i < 800; i++) {
        const { data } = await api.request('getPaper', { params })
        if (data.status !== 'ingesting') return data
        await delay(40)
      }
      throw new Error('PDF worker timeout')
    }
    const { revision } = await settle()
      expect(instance.db.pragma('user_version', { simple: true })).toBe(9)
    const first = await api.request('reveal', { params, body: { revision, after_seq: 0 } })
    const [kept, lost] = first.data.posts.filter(p => p.kind === 'text' && p.text.length > 80)
    const key = (id: number) => ({ id: String(id) })
    const note = await api.request('reply', { params: key(kept.id), body: { text: 'still attached', request_id: randomUUID() } })
    const excerptBefore = (await api.request('notes')).data.items.find(item => item.post_id === note.data.post.id)
    expect(excerptBefore?.source_post_id).toBe(kept.id)
    await api.request('like', { params: key(kept.id), body: { note: 'bookmark' } })
    await api.request('reply', { params: key(lost.id), body: { text: 'detached reply', request_id: randomUUID() } })
    await api.request('like', { params: key(lost.id), body: { note: 'detached bookmark' } })
    const collection = (await api.request('createCollection', { body: { name: 'Research' } })).data
    const collectionParams = key(collection.id)
    await api.request('addMember', { params: collectionParams, body: { item_type: 'post', item_id: lost.id } })
    const addedAt = (await api.request('collectionPosts', { params: collectionParams })).data.items[0].added_at
    await api.request('progress', { params, body: { revision, read_seq: kept.seq! } })
    await api.request('patchPaper', { params, body: { title: 'Custom title' } })
    await api.request('updateSettings', { body: { shred: { min: 10, target: 32, keep_max: 45, hard_max: 50 } } })
    // Simulate text discarded by a newer extractor.
    instance.db.prepare('UPDATE posts SET text=? WHERE id=?').run('Obsolete extracted passage', lost.id)

    await api.request('reanalyzePaper', { params, body: { revision } })
    await expect(api.request('reanalyzePaper', { params, body: { revision } })).rejects.toMatchObject({ status: 409 })
    await expect(api.request('dropPdf', { params })).rejects.toMatchObject({ status: 409 })
    const updated = await settle()
    expect(updated).toMatchObject({ status: 'ready', revision: revision + 1, title: 'Custom title',
      error: null, detached_count: 2 })
    const { data: discussion } = await api.request('thread', { params: key(kept.id) })
    expect(discussion).toMatchObject({
      root: { liked: true, like_note: 'bookmark' }, replies: [{ id: note.data.post.id, text: 'still attached' }],
    })
    expect(discussion.root.text.length).toBeLessThan(kept.text.length)
    const excerptAfter = (await api.request('notes')).data.items.find(item => item.post_id === note.data.post.id)
    expect(excerptAfter?.source_post_id).toBe(excerptBefore?.source_post_id)
    expect(updated.read_seq).toBeGreaterThan(discussion.root.seq!)
    expect(updated.revealed_seq).toBeGreaterThan(first.data.revealed_seq)
    const archive = await api.request('detachedRecords', { params })
    expect(archive.data.items.map(item => item.exact)).toEqual(['Obsolete extracted passage', 'Obsolete extracted passage'])
    expect(archive.data.items.some(item => item.like_note === 'detached bookmark')).toBe(true)
    expect(archive.data.items.some(item => item.post_text === 'detached reply')).toBe(true)
    await expect(api.request('reveal', { params, body: { revision, after_seq: 0 } })).rejects.toMatchObject({ code: 'stale_revision' })
    const { data: timeline } = await api.request('timeline', { params })
    expect(timeline.batches[0].last_seq).toBe(updated.revealed_seq)
    expect(instance.db.pragma('foreign_key_check')).toEqual([])
    instance.db.exec("INSERT INTO posts_fts(posts_fts,rank) VALUES('integrity-check',1)")

    const filename = readdirSync(join(dir, 'pdfs'))[0]
    writeFileSync(join(dir, 'pdfs', filename), '%PDF-damaged test file')
    await api.request('reanalyzePaper', { params, body: { revision: updated.revision } })
    expect(await settle()).toMatchObject({ status: 'ready', revision: updated.revision, detached_count: 2, error: expect.any(String) })
    expect((await api.request('getPost', { params: key(kept.id) })).data.like_note).toBe('bookmark')
    const bookmark = archive.data.items.find(item => item.like_note === 'detached bookmark')!
    expect((await api.request('collectionPosts', { params: collectionParams })).data.items).toEqual([])
    await api.request('reattach', { params: { ...params, record_id: String(bookmark.id) },
      body: { revision: updated.revision, post_id: kept.id, merge_like: true } })
    expect((await api.request('collectionPosts', { params: collectionParams })).data.items).toMatchObject([
      { post: { root_id: kept.id, text: 'detached bookmark' }, added_at: addedAt },
    ])
    expect(instance.db.pragma('foreign_key_check')).toEqual([])
    await api.request('dropPdf', { params })
    await expect(api.request('reanalyzePaper', { params, body: { revision: updated.revision } })).rejects.toMatchObject({ code: 'pdf_dropped' })
  } finally {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
