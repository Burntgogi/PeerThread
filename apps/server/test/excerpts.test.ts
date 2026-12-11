import { expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRound2Client } from '@xpaper/shared'
import { createApp } from '../src/app.ts'

test('exports unrevealed highlights with original paragraph and safely reattaches an archived bookmark', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-excerpts-'))
  const instance = createApp({ dataDir: dir })
  const db = instance.db
  const api = createRound2Client('http://127.0.0.1:8787', (url, options) => {
    const headers = new Headers(options?.headers)
    headers.set('host', '127.0.0.1:8787')
    return Promise.resolve(instance.app.request(String(url), { ...options, headers }))
  })
  const stamp = '2026-12-01T00:00:00.000Z'
  try {
    const paper = db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,authors,year,venue,doi,post_count,page_count) VALUES(?,'Research','ready',0,?,'[\"Kim\"]',2025,'Journal','10.1/test',3,12)")
    const section = db.prepare("INSERT INTO sections(paper_id,ord,level,title,kind,first_seq,last_seq) VALUES(?,1,1,'Methods','body',1,3)")
    const post = db.prepare("INSERT INTO posts(paper_id,section_id,seq,thread_id,thread_pos,thread_len,text,source,src_start,src_end,author_type,kind,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'paper','text','done',?)")
    const source = (page: number) => JSON.stringify({ page, bbox: null, page_label: 'iv' })
    for (const key of ['a', 'b']) {
      const id = Number(paper.run(key.repeat(64), stamp).lastInsertRowid)
      section.run(id)
      post.run(id, id, 1, 1, 1, 2, 'Design of experiment.', source(4), 0, 21, stamp)
      post.run(id, id, 2, 1, 2, 2, 'Second sentence.', source(4), 22, 38, stamp)
      post.run(id, id, 3, 2, 1, 1, 'Design of experiment.', source(12), 42, 63, stamp)
    }
    const like = db.prepare('INSERT INTO likes(post_id,note,liked_at) VALUES(?,?,?)')
    like.run(1, 'existing note', stamp)
    like.run(2, null, stamp)
    db.prepare("INSERT INTO detached_records(paper_id,revision,original_post_id,exact,prefix,suffix,page,post_text,author_type,liked_at,like_note,created_at) VALUES(1,1,500,?,'','',5,?,'paper',?,?,?)")
      .run('Design of our experiment.', 'Design of our experiment.', stamp, 'archived note', stamp)
    const params = { id: '1' }
    expect((await api.request('getPaper', { params })).data.citekey).toBe('xp-1')
    await api.request('patchPaper', { params, body: { citekey: 'kim2025research' } })
    await expect(api.request('patchPaper', { params: { id: '2' }, body: { citekey: 'KIM2025Research' } }))
      .rejects.toMatchObject({ code: 'citekey_taken' })
    const defaultNotes = (await api.request('notes')).data.items
    expect(defaultNotes.map(n => n.kind)).toEqual(['like', 'like'])
    const notes = (await api.request('notes', { query: { include_likes: 'true', include_context: 'true' } })).data.items
    const heart = notes.find(n => n.kind === 'highlight')!
    expect(heart).toMatchObject({ quote: 'Second sentence.', seq: 2, page_label: 'iv', paper: { title: 'Research', authors: ['Kim'], doi: '10.1/test' },
      paragraph: { first_seq: 1, last_seq: 2, post_count: 2, text: 'Design of experiment. Second sentence.' } })
    const archived = notes.find(n => n.seq === null)!
    expect(archived.paragraph).toBeUndefined()
    expect(archived.provenance).toEqual({ pdf_sha256: 'a'.repeat(64), revision: 1, pdf_available: true, location: 'unconfirmed' })
    expect(heart.provenance?.location).toBe('linked')
    expect(heart.paper.citekey).toBe('kim2025research')
    const roman = { start_page: 1, end_page: 3, start_number: 1, style: 'roman' } as const
    const arabic = { start_page: 4, end_page: 12, start_number: 93, style: 'decimal' } as const
    await api.request('patchPaper', { params, body: { page_ranges: [arabic, roman] } })
    await expect(api.request('patchPaper', { params, body: { page_ranges: [arabic, { ...roman, end_page: 4 }] } }))
      .rejects.toMatchObject({ status: 400 })
    expect((await api.request('getPaper', { params })).data.page_ranges).toEqual([roman, arabic])
    const checked = (await api.request('reviewCitation', { body: { key: heart.key, token: heart.review_token!,
      review: { quote: 'Verified transcription.', end_page: 5 } } })).data
    expect(checked).toMatchObject({ page: 4, page_label: '93', page_label_manual: true,
      citation_review: { quote: 'Verified transcription.', end_page: 5, end_label: '94', printed_range: '93–94' } })
    const reviewedSearch = (await api.request('notes', { query: {
      q: 'verified transcription second', include_likes: 'true',
    } })).data.items
    expect(reviewedSearch.map(item => item.key)).toEqual([heart.key])
    await api.request('patchPaper', { params, body: { page_ranges: [
      { ...roman, end_page: 4 }, { ...arabic, start_page: 5, start_number: 1 },
    ] } })
    const mixed = (await api.request('reviewCitation', { body: { key: heart.key, token: heart.review_token!,
      review: { quote: 'Verified transcription.', end_page: 6 } } })).data
    expect(mixed).toMatchObject({ page_label: 'iv', citation_review: { end_label: '2', printed_range: null } })
    await api.request('patchPaper', { params, body: { page_ranges: [
      { ...arabic, end_page: 4 }, { ...arabic, start_page: 5, end_page: 5, start_number: 1 },
      { ...arabic, start_page: 6, start_number: 95 },
    ] } })
    const reset = (await api.request('selectedExcerpts', { body: { keys: [heart.key], include_context: false } })).data.items[0]
    expect(reset).toMatchObject({ page_label: '93', citation_review: { end_label: '95', printed_range: null } })
    expect((await api.request('getPost', { params: { id: '2' } })).data.source).toMatchObject({ page: 4, page_label: '93' })
    await expect(api.request('reviewCitation', { body: { key: heart.key, token: '0'.repeat(64), review: null } }))
      .rejects.toMatchObject({ code: 'excerpt_changed' })
    db.prepare('UPDATE posts SET text=? WHERE id=2').run('Changed after analysis.')
    expect((await api.request('selectedExcerpts', { body: { keys: [heart.key], include_context: false } }))
      .data.items[0].citation_review).toBeUndefined()
    db.prepare('UPDATE posts SET text=? WHERE id=2').run(heart.quote)
    await api.request('reviewCitation', { body: { key: heart.key, token: heart.review_token!, review: null } })
    expect((await api.request('notes', { query: { q: 'verified transcription', include_likes: 'true' } })).data.items).toHaveLength(0)
    await api.request('patchPaper', { params, body: { page_ranges: [] } })
    const selected = (await api.request('selectedExcerpts', { body: { keys: [archived.key, heart.key], include_context: true } })).data.items
    expect(selected).toEqual([archived, heart])
    const likes = (await api.request('likes', { query: { include_context: 'true' } })).data.items
    expect(likes.find(item => item.post.id === 2)?.excerpt).toEqual(heart)
    const partial = (await api.request('selectedExcerpts', {
      body: { keys: [heart.key, '999990', archived.key, heart.key], allow_missing: true, include_context: true },
    })).data
    expect(partial).toEqual({ items: [heart, archived], missing_keys: ['999990'] })
    like.run(4, '편향의 영향은 작음', stamp)
    const recovered = (await api.request('notes', { query: { q: '영향 편향'.normalize('NFD') } })).data
    expect(recovered.items.map(item => item.post_id)).toEqual([4])
    expect((await api.request('notes', { query: { q: 'note archived' } })).data.items[0]?.key).toBe(archived.key)
    db.prepare('UPDATE posts SET text=? WHERE id=?').run('편향으로 인해 영향을 받는다', 4)
    db.prepare('UPDATE posts SET text=? WHERE id=?').run('편향 완화', 5)
    const search = { q: '편향', limit: '1', include_unrevealed: 'true' } as const
    const exact = (await api.request('search', { query: search })).data
    expect(exact.items.map(item => item.post.id)).toEqual([5])
    expect(exact.next_cursor).toBeTruthy()
    expect((await api.request('search', { query: { ...search, cursor: exact.next_cursor! } })).data.items.map(item => item.post.id)).toEqual([4])
    const splitQuery = { q: 'Design Second', paper_id: '1' } as const
    expect((await api.request('search', { query: { ...splitQuery, include_unrevealed: 'true' } })).data.items).toHaveLength(0)
    expect((await api.request('search', { query: { ...splitQuery, unit: 'paragraph' } })).data.items).toHaveLength(0)
    expect((await api.request('search', { query: { ...splitQuery, include_unrevealed: 'true', scope: 'liked', unit: 'paragraph' } }))
      .data.items).toMatchObject([{ post: { id: 1, seq: 1 }, unrevealed: true }])

    const archive = (await api.request('detachedRecords', { params, query: { with_candidates: 'true' } })).data.items[0]
    expect(archive.candidates?.[0]).toMatchObject({ post_id: 1, page: 4, liked: true })
    expect(archive.candidates?.some(c => c.page === 12)).toBe(false)
    const reattach = (post_id: number, revision = 1, merge_like = false) => api.request('reattach', {
      params: { ...params, record_id: String(archive.id) }, body: { post_id, revision, merge_like },
    })
    await expect(reattach(1, 9)).rejects.toMatchObject({ code: 'stale_revision' })
    await expect(reattach(4)).rejects.toMatchObject({ status: 404 })
    await expect(reattach(1)).rejects.toMatchObject({ code: 'like_exists' })
    expect((await api.request('getPaper', { params })).data.detached_count).toBe(1)
    const updated = (await reattach(1, 1, true)).data
    expect(updated).toMatchObject({ read_seq: 0, revealed_seq: 0, detached_count: 0, reply_count: 1 })
    await expect(reattach(1, 1, true)).rejects.toMatchObject({ status: 404 })
    await expect(api.request('selectedExcerpts', { body: { keys: [archived.key], include_context: false } })).rejects.toMatchObject({ code: 'excerpt_changed' })
    const updatedNotes = (await api.request('notes')).data.items
    expect(updatedNotes.find(n => n.text === 'existing note')).toMatchObject({ quote: 'Design of experiment.', page: 4 })
    expect(updatedNotes.find(n => n.text === 'archived note')).toMatchObject({ kind: 'reply', seq: 1, quote: 'Design of our experiment.', page: 5, page_label: null })

    const collection = (await api.request('createCollection', { body: { name: 'Seminar' } })).data
    const record = db.prepare(`INSERT INTO detached_records(paper_id,revision,original_post_id,exact,prefix,suffix,page,post_text,author_type,created_at)
      VALUES(1,1,501,'Archived collection excerpt','','',4,'Archived collection excerpt','paper',?)`).run(stamp)
    db.prepare('INSERT INTO detached_collection_posts VALUES(?,?,?)').run(record.lastInsertRowid, collection.id, stamp)
    await api.request('reattach', { params: { ...params, record_id: String(record.lastInsertRowid) },
      body: { post_id: 1, revision: 1 } })
    expect((await api.request('collectionPosts', { params: { id: String(collection.id) } })).data.items).toMatchObject([
      { post: { root_id: 1, text: 'Archived collection excerpt', liked: false }, added_at: stamp },
    ])
    expect((await api.request('getPost', { params })).data.like_note).toBe('existing note')

    const bundle = {
      format: 'xpaper-notes-1' as const,
      items: [
        { pdf_sha256: 'a'.repeat(64), page: 4, quote: 'Design of experiment.', note: 'Seminar question' },
        { pdf_sha256: 'c'.repeat(64), page: 4, quote: 'Design of experiment.', note: 'Unavailable PDF' },
      ],
    }
    const preview = (await api.request('importExcerpts', { body: { bundle } })).data
    expect(preview.applied).toBe(0)
    expect(preview.matches).toEqual([
      { index: 0, paper_id: 1, seq: 1, status: 'matched' },
      { index: 1, paper_id: null, seq: null, status: 'unmatched' },
    ])
    const confirm = (token: string) => api.request('importExcerpts', { body: { bundle, confirm: token } })
    await expect(confirm('stale')).rejects.toMatchObject({ code: 'bundle_changed' })
    expect((await confirm(preview.token)).data.applied).toBe(1)
    expect((await confirm(preview.token)).data.applied).toBe(0)
    expect((await api.request('notes', { query: { q: 'Seminar question' } })).data.items).toMatchObject([
      { kind: 'reply', seq: 1, page: 4, text: 'Seminar question' },
    ])
    post.run(1, 1, 4, 3, 1, 1, 'Design of experiment.', source(4), 65, 86, stamp)
    await expect(confirm(preview.token)).rejects.toMatchObject({ code: 'bundle_changed' })
    expect((await api.request('importExcerpts', { body: { bundle } })).data.matches[0]).toMatchObject({ status: 'ambiguous' })
    post.run(1, 1, 5, 4, 1, 1, 'Code: https://github.com/sample/project. https://github.com.evil.example/repo', source(4), 90, 170, stamp)
    expect((await api.request('paperBrief', { params })).data.artifacts).toEqual([
      { url: 'https://github.com/sample/project', seq: 5 },
    ])
    expect(db.pragma('foreign_key_check')).toEqual([])
  } finally {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
