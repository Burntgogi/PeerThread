import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { charLen, routes, type BusinessEvent, type RouteName, type RouteResponse } from '@xpaper/shared'
import { createApp } from '../src/app.ts'
import { Ingest } from '../src/ingest/ingest.ts'

const fixture = readFileSync(new URL('./fixtures/1706.03762.pdf', import.meta.url))
const host = '127.0.0.1:8787'
const pdf = () => {
  const data = new FormData()
  data.append('file', new Blob([fixture], { type: 'application/pdf' }), '1706.03762.pdf')
  return data
}

test('reader flow, persisted boundaries, revision, streaming jobs and cascading cleanup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-test-'))
  const events: BusinessEvent[] = []
  let instance = createApp({ dataDir: dir, onEvent: event => events.push(event) })
  const request = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
    instance.app.request('http://' + host + path, {
      method, headers: { host, 'x-xpaper-csrf': '1', ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    })
  const parseResponse = async <N extends RouteName, S extends keyof (typeof routes)[N]['responses']>(
    key: N, status: S, response: Response | Promise<Response>,
  ) => {
    const result = await response
    if (result.status !== status) throw new Error(key + ': expected ' + String(status) + ', got ' + result.status + ' ' + await result.text())
    const schema = (routes[key].responses as Record<PropertyKey, unknown>)[status]
    if (typeof schema === 'object' && schema && 'parse' in schema && typeof schema.parse === 'function') {
      return schema.parse(status === 204 ? undefined : await result.json()) as RouteResponse<N, S>
    }
    throw new Error('Not a JSON route')
  }
  async function waitUntil<T>(reader: () => Promise<T>, ready: (item: T) => boolean) {
    for (let i = 0; i < 200; i++) {
      const value = await reader()
      if (ready(value)) return value
      await pause(40)
    }
    throw new Error('Operation did not finish')
  }
  try {
    const presets = await parseResponse('presets', 200, request('/api/agents/presets'))
    expect(presets.roles).toContainEqual(expect.objectContaining({ handle: 'advisor', recommended_max_output_tokens: 2048 }))
    expect(instance.db.prepare('SELECT handle FROM agents ORDER BY handle').all()).toEqual([{ handle: 'critic' }, { handle: 'summarizer' }])
    const badHost = await request('/api/papers', 'GET', undefined, { host: 'somewhere.invalid:8787' })
    expect(badHost.status).toBe(403)
    const badOrigin = await request('/api/ws', 'GET', undefined, { origin: 'http://localhost:51730', upgrade: 'websocket' })
    expect(badOrigin.status).toBe(403)
    const noCsrf = await request('/api/papers', 'POST', pdf(), { 'x-xpaper-csrf': '' })
    expect(noCsrf.status).toBe(403)
    expect(noCsrf.headers.has('access-control-allow-origin')).toBe(false)
    const invalidPdf = new FormData()
    invalidPdf.append('file', new Blob(['not-pdf']), 'bad.pdf')
    const invalidResponse = await request('/api/papers', 'POST', invalidPdf)
    expect(invalidResponse.status).toBe(400)
    expect((await invalidResponse.json()).error.code).toBe('not_a_pdf')
    expect(readdirSync(join(dir, 'tmp'))).toEqual([])

    const { paper: uploaded } = await parseResponse('uploadPaper', 202, request('/api/papers', 'POST', pdf()))
    const base = '/api/papers/' + uploaded.id
    const paper = await waitUntil(() => parseResponse('getPaper', 200, request(base)), item => item.status !== 'ingesting')
    expect(paper).toMatchObject({ title: 'Attention Is All You Need', status: 'ready' })
    expect(paper.revision).toBe(2)
    expect(paper.post_count).toBeGreaterThan(250)
    expect(paper.warnings).toEqual([])
    expect(await parseResponse('uploadPaper', 200, request('/api/papers', 'POST', pdf())))
      .toMatchObject({ duplicate: true, paper: { id: paper.id } })
    const part = await request(base + '/pdf', 'GET', undefined, { range: 'bytes=0-4' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 0-4/' + fixture.length)
    expect(await part.text()).toBe('%PDF-')
    const badRange = await request(base + '/pdf', 'GET', undefined, { range: 'bytes=99999999-' })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-range')).toBe('bytes */' + fixture.length)
    expect((await request(base + '/pdf', 'HEAD')).headers.get('content-length')).toBe(String(fixture.length))

    const reveal = (after_seq: number, count = 30, revision = paper.revision) =>
      request(base + '/reveal', 'POST', { after_seq, count, revision })
    const first = await parseResponse('reveal', 200, reveal(0))
    expect(first.posts[0].seq).toBe(1)
    expect(first.posts.some(item => item.source?.bbox)).toBe(true)
    expect((await parseResponse('reveal', 200, reveal(0, 5))).batch).toEqual(first.batch)
    expect((await parseResponse('reveal', 409, reveal(2))).error.code).toBe('cursor_conflict')
    expect((await parseResponse('reveal', 409, reveal(first.revealed_seq, 30, 1))).error.code).toBe('stale_revision')
    const second = await parseResponse('reveal', 200, reveal(first.revealed_seq))
    const timeline = await parseResponse('timeline', 200, request(base + '/posts?limit=1'))
    expect(timeline.batches[0]).toMatchObject(second.batch!)
    const old = await parseResponse('timeline', 200, request(base + '/posts?cursor=' + timeline.next_cursor))
    expect(old.batches[0]).toMatchObject(first.batch!)
    instance.close()
    instance = createApp({ dataDir: dir, onEvent: event => events.push(event) })
    expect((await parseResponse('timeline', 200, request(base + '/posts'))).batches).toEqual([...timeline.batches, ...old.batches])
    const source = first.posts.find(item => item.kind === 'text')!
    const root = '/api/posts/' + source.id
    const around = await parseResponse('around', 200, request(base + '/posts/around?seq=' + source.seq))
    expect(around.target_id).toBe(source.id)
    expect(around.batch).toMatchObject(first.batch!)
    const upcoming = await parseResponse('around', 200, request(base + '/posts/around?seq=' + (second.revealed_seq + 1)))
    expect(upcoming.batch).toBeNull()
    const initialProgress = await parseResponse('getPaper', 200, request(base))
    const brief = await parseResponse('paperBrief', 200, request(base + '/brief'))
    expect(brief).toMatchObject({ abstract_kind: 'explicit', abstract_recovery: null })
    expect(brief.abstract).toMatch(/limited training data\.$/u)
    expect(brief.abstract).not.toMatch(/Equal contribution|NIPS 2017/u)
    expect(brief.media.length).toBeGreaterThan(0)
    expect(await parseResponse('getPaper', 200, request(base))).toEqual(initialProgress)
    const preview = await parseResponse('around', 200, request(base + '/posts/around?seq=79&include_unrevealed=true'))
    const hidden = preview.preview?.posts.find(post => post.seq === 79)!
    expect(preview.batch).toBeNull()
    expect(preview.target_id).toBe(hidden.id)
    expect(preview.preview?.section).toEqual(hidden.section)
    expect(preview.preview?.posts.length).toBeLessThanOrEqual(15)
    const hiddenPath = '/api/posts/' + hidden.id
    await parseResponse('like', 200, request(hiddenPath + '/like', 'PUT', {}))
    const savedNote = await parseResponse('like', 200, request(hiddenPath + '/like', 'PUT', { note: '  근거 확인 #방법  ' }))
    expect(savedNote.like_note).toBe('근거 확인 #방법')
    const tagged = await parseResponse('notes', 200, request('/api/notes?tag=' + encodeURIComponent('방법')))
    expect(tagged.items).toMatchObject([{ post_id: hidden.id, text: '근거 확인 #방법' }])
    expect(await parseResponse('like', 200, request(hiddenPath + '/like', 'PUT', { note: '  ' })))
      .toMatchObject({ liked: true, like_note: null })
    const searchTerm = hidden.text.match(/[a-z]{3,}/iu)![0]
    const searchPath = '/api/search?scope=liked&q=' + encodeURIComponent(searchTerm)
    expect((await parseResponse('search', 200, request(searchPath))).items).toHaveLength(0)
    expect((await parseResponse('search', 200, request(searchPath + '&include_unrevealed=true'))).items[0])
      .toMatchObject({ unrevealed: true, post: { id: hidden.id, liked: true } })
    const annotated = await parseResponse('reply', 201, request(hiddenPath + '/replies', 'POST', { request_id: randomUUID(), text: '미리보기 메모' }))
    expect((await parseResponse('thread', 200, request(hiddenPath + '/thread'))).replies.some(item => item.id === annotated.post.id)).toBe(true)
    expect((await request('/api/posts/' + annotated.post.id, 'DELETE')).status).toBe(204)
    await parseResponse('unlike', 200, request(hiddenPath + '/like', 'DELETE'))
    expect(await parseResponse('getPaper', 200, request(base))).toMatchObject({
      read_seq: initialProgress.read_seq, revealed_seq: initialProgress.revealed_seq, last_opened_at: initialProgress.last_opened_at,
      resume: initialProgress.resume, finished_at: null,
    })
    const anchored = await parseResponse('timeline', 200, request(base + '/posts?limit=1&until_seq=1'))
    expect(anchored.batches).toHaveLength(1)
    expect(anchored.batches[0].posts[0].seq).toBe(1)
    const readAt = Date.now()
    const position = (seq: number, observed_at: number) => parseResponse('progress', 200, request(base + '/progress', 'PUT',
      { revision: paper.revision, read_seq: second.revealed_seq, position: { seq, observed_at } }))
    await position(second.revealed_seq, readAt)
    await position(10, readAt + 500)
    await position(second.revealed_seq, readAt + 200)
    instance.close()
    instance = createApp({ dataDir: dir, onEvent: event => events.push(event) })
    expect(await parseResponse('getPaper', 200, request(base))).toMatchObject({
      revealed_seq: second.revealed_seq, read_seq: second.revealed_seq,
      resume: { seq: 10, excerpt: first.posts[9].text.slice(0, 140), post_id: first.posts[9].id }, finished_at: null,
    })
    const update = (read_seq: number) => parseResponse('progress', 200, request(base + '/progress', 'PUT', { revision: paper.revision, read_seq }))
    expect((await update(999999)).read_seq).toBe(second.revealed_seq)
    expect((await update(1)).read_seq).toBe(second.revealed_seq)
    expect((await update(0)).finished).toBe(false)
    expect((await parseResponse('completion', 200, request(base + '/completion', 'PUT', { revision: paper.revision, finished: true }))).finished_at).toBeTruthy()

    const project = await parseResponse('createCollection', 201, request('/api/collections', 'POST', { name: '읽을 논문', kind: 'project' }))
    const folder = await parseResponse('createCollection', 201, request('/api/collections', 'POST', { name: '딥러닝', parent_id: project.id }))
    expect((await request('/api/collections/' + project.id, 'PATCH', { parent_id: folder.id })).status).toBe(400)
    expect((await request('/api/collections/' + folder.id + '/items', 'PUT', { item_type: 'paper', item_id: paper.id })).status).toBe(204)
    expect((await request('/api/collections/' + folder.id + '/items', 'PUT', { item_type: 'post', item_id: source.id })).status).toBe(204)
    expect((await parseResponse('listPapers', 200, request('/api/papers?collection_id=' + project.id))).items[0].id).toBe(paper.id)
    expect((await parseResponse('listPapers', 200, request('/api/papers?recursive=false&collection_id=' + project.id))).items).toEqual([])
    expect((await parseResponse('like', 200, request(root + '/like', 'PUT', { note: '핵심' }))).liked).toBe(true)
    expect((await parseResponse('likes', 200, request('/api/likes?collection_id=' + project.id))).items.map(item => item.post.id)).toEqual([source.id])
    expect((await parseResponse('unlike', 200, request(root + '/like', 'DELETE'))).liked).toBe(false)

    const firstSearch = await parseResponse('search', 200, request('/api/search?q=attention&limit=1'))
    expect(firstSearch.items[0].snippet).toContain('<mark>')
    const nextSearch = await parseResponse('search', 200, request('/api/search?q=attention&limit=1&cursor=' + firstSearch.next_cursor))
    expect(nextSearch.items[0].post.id).not.toBe(firstSearch.items[0].post.id)
    const replyPayload = { request_id: randomUUID(), text: '@Summarizer @SUMMARIZER 어떤 주장인가요? #연구질문' }
    const reply = () => parseResponse('reply', 201, request(root + '/replies', 'POST', replyPayload))
    const created = await reply()
    expect(created.jobs).toHaveLength(1)
    expect((await reply()).post.id).toBe(created.post.id)
    // A liked reply can carry a second note; both point back to the paper passage.
    const noteLike = '/api/posts/' + created.post.id + '/like'
    await parseResponse('like', 200, request(noteLike, 'PUT', { note: '다시 검토 #연구질문 #방법' }))
    const notePath = '/api/notes?limit=1&paper_id=' + paper.id + '&tag=' + encodeURIComponent('#연구질문')
    const notes = await parseResponse('notes', 200, request(notePath))
    const older = await parseResponse('notes', 200, request(notePath + '&cursor=' + notes.next_cursor))
    expect([notes.items[0].kind, older.items[0].kind].sort()).toEqual(['like', 'reply'])
    expect(notes.items[0].key).not.toBe(older.items[0].key)
    for (const note of [...notes.items, ...older.items]) {
      expect(note).toMatchObject({ quote: source.text, seq: source.seq, page: source.source?.page, post_id: created.post.id })
    }
    expect(older.next_cursor).toBeNull()
    expect((await parseResponse('notes', 200, request('/api/notes?tag=' + encodeURIComponent('연구')))).items).toEqual([])
    expect((await parseResponse('notes', 200, request('/api/notes?q=' + encodeURIComponent('다시 검토')))).items[0].kind).toBe('like')
    await parseResponse('unlike', 200, request(noteLike, 'DELETE'))
    const reused = await parseResponse('reply', 409, request(root + '/replies', 'POST', { ...replyPayload, text: '다른 질문' }))
    expect(reused.error.code).toBe('request_id_conflict')
    const jobPath = (id: number) => '/api/jobs/' + id
    const job = (id: number) => parseResponse('job', 200, request(jobPath(id)))
    const jobId = created.jobs[0].id
    const partial = await waitUntil(() => job(jobId), item => item.last_seq_no > 0)
    expect(partial).toMatchObject({ status: 'running' })
    expect(partial.partial_text).toBeTruthy()
    const done = await waitUntil(() => job(jobId), item => item.status === 'done')
    const deltas = events.filter(event => event.type === 'job.delta' && event.data.job_id === jobId)
    expect(done.last_seq_no).toBe(deltas.length)
    const answer = await parseResponse('getPost', 200, request('/api/posts/' + done.reply_post_id))
    expect(answer.text.length).toBeGreaterThan(60)
    expect(answer.meta).toMatchObject({ evidence_status: 'valid', evidence: [{ seq: source.seq, page: source.source?.page }] })
    expect((await parseResponse('thread', 200, request(root + '/thread'))).replies).toHaveLength(2)

    const critic = await parseResponse('reply', 201, request(root + '/replies', 'POST', { text: '@critic 문제점은?', request_id: randomUUID() }))
    const criticJob = critic.jobs[0]
    await waitUntil(() => job(criticJob.id), item => item.last_seq_no > 0)
    const cancel = () => parseResponse('cancelJob', 200, request(jobPath(criticJob.id) + '/cancel', 'POST'))
    expect(await cancel()).toMatchObject({ status: 'cancelled', partial_text: null })
    expect((await cancel()).status).toBe('cancelled')
    const retryBody = { request_id: randomUUID() }
    const retryPath = jobPath(criticJob.id) + '/retry'
    const retry = () => parseResponse('retryJob', 201, request(retryPath, 'POST', retryBody))
    const secondJob = await retry()
    expect(secondJob.reply_post_id).toBe(criticJob.reply_post_id)
    expect((await retry()).id).toBe(secondJob.id)
    expect((await request(retryPath, 'POST', { request_id: randomUUID() })).status).toBe(409)
    await waitUntil(() => job(secondJob.id), item => item.status === 'done')
    const spec = { agent_id: criticJob.agent_id!, kind: 'key_points', request_id: randomUUID() }
    const makeThread = () => parseResponse('createAgentThread', 202, request(base + '/agent-threads', 'POST', spec))
    const agentThread = await makeThread()
    expect((await makeThread()).job.id).toBe(agentThread.job.id)
    await waitUntil(() => job(agentThread.job.id), item => item.status === 'done')
    const threadPage = await parseResponse('timeline', 200, request(base + '/posts'))
    const group = threadPage.agent_threads?.[0]
    const pending = await parseResponse('reply', 201, request(root + '/replies', 'POST', {
      request_id: randomUUID(), text: '@summarizer 확인을 위해 요청합니다.',
    }))
    await parseResponse('patchPaper', 200, request(base, 'PATCH', { ai_policy: 'blocked' }))
    expect((await job(pending.jobs[0].id)).status).toBe('cancelled')
    expect((await request(root + '/replies', 'POST', { request_id: randomUUID(), text: '@summarizer 확인' })).status).toBe(403)
    expect((await request(base + '/agent-threads', 'POST', { ...spec, request_id: randomUUID() })).status).toBe(403)
    expect((await request('/api/jobs/' + pending.jobs[0].id + '/retry', 'POST', { request_id: randomUUID() })).status).toBe(403)
    const plainReply = await parseResponse('reply', 201, request(root + '/replies', 'POST', {
      request_id: randomUUID(), text: 'AI 차단 중에도 남기는 메모',
    }))
    expect(plainReply.jobs).toHaveLength(0)
    await parseResponse('patchPaper', 200, request(base, 'PATCH', { ai_policy: 'allow_configured' }))
    const audit = await parseResponse('createAgentThread', 202, request(base + '/agent-threads', 'POST', {
      ...spec, kind: 'reproducibility_audit', request_id: randomUUID(),
    }))
    await waitUntil(() => job(audit.job.id), item => item.status === 'done')
    const afterAudit = await parseResponse('timeline', 200, request(base + '/posts'))
    expect(afterAudit.agent_threads?.find(item => item.id === audit.placeholder.id)).toMatchObject({ kind: 'reproducibility_audit' })
    expect(group).toMatchObject({ id: agentThread.placeholder.id, kind: 'key_points' })
    expect(group?.posts).toHaveLength(3)
    expect(group?.posts[0].meta).toMatchObject({
      agent_model: '모의 응답', coverage: { scope: 'paper', sampled: 15, total: expect.any(Number), tool_reads: 0 },
    })
    expect(group!.posts[0].meta.coverage!.total).toBeGreaterThan(15)
    for (const item of group!.posts) {
      expect(item).toMatchObject({ kind: 'agent_thread', status: 'done', quotes: expect.any(Array) })
      expect(item.meta.evidence_status).toBe('valid')
      expect(item.meta.evidence?.[0]?.page).toBeGreaterThan(0)
      expect(charLen(item.text)).toBeLessThanOrEqual(200)
      expect(item.author_type === 'agent' && item.quotes?.every(seq => seq <= paper.post_count)).toBe(true)
    }
    const corpus = instance.db.prepare('SELECT id,kind,meta FROM posts WHERE paper_id=?').all(paper.id) as { id: number; kind: string; meta: string }[]
    const byId = new Map(corpus.map(item => [item.id, item]))
    const linked = corpus.filter(item => JSON.parse(item.meta).media_refs?.length)
    expect(linked.length).toBeGreaterThan(5)
    for (const origin of linked) for (const mediaId of JSON.parse(origin.meta).media_refs) {
      const media = byId.get(mediaId)!
      expect(media.kind).toBe('media')
      expect(JSON.parse(media.meta).mentioned_by).toContain(origin.id)
    }
    const fts = instance.db.prepare("SELECT p.kind FROM posts_fts JOIN posts p ON p.id=posts_fts.rowid WHERE posts_fts MATCH 'scaled' AND p.kind='media'").all()
    expect(fts.length).toBeGreaterThan(0)
    const altIndex = instance.db.prepare(`SELECT p.id FROM posts_fts JOIN posts p ON p.id=posts_fts.rowid
      WHERE posts_fts MATCH 'eos' AND p.kind='media' AND json_extract(p.meta,'$.media.label')='Figure 3'`).all()
    expect(altIndex).toHaveLength(1)
    const notifications = await parseResponse('notifications', 200, request('/api/notifications?unread=true'))
    expect(notifications.unread_count).toBeGreaterThan(1)
    const read = await parseResponse('readNotifications', 200, request('/api/notifications/read', 'POST', { ids: [notifications.items[0].id] }))
    expect(read.unread_count).toBe(notifications.unread_count - 1)
    expect((await parseResponse('today', 200, request('/api/stats/today'))).batches).toBe(2)

    expect((await parseResponse('dropPdf', 200, request(base + '/pdf', 'DELETE'))).pdf_state).toBe('dropped')
    expect((await request(base + '/pdf')).status).toBe(409)
    instance.db.prepare('UPDATE papers SET abstract_kind=NULL WHERE id=?').run(paper.id)
    expect((await parseResponse('paperBrief', 200, request(base + '/brief'))).abstract_recovery).toBe('needs_pdf')
    const recover = (revision: number) => request(base + '/brief/abstract', 'POST', { revision })
    expect((await parseResponse('recoverAbstract', 409, recover(paper.revision))).error.code).toBe('pdf_dropped')
    expect(await parseResponse('uploadPaper', 200, request('/api/papers', 'POST', pdf())))
      .toMatchObject({ duplicate: true, reattached: true, paper: { id: paper.id, pdf_state: 'kept' } })
    const original = join(dir, 'pdfs', readdirSync(join(dir, 'pdfs'))[0])
    renameSync(original, original + '.absent')
    try {
      expect((await parseResponse('paperBrief', 200, request(base + '/brief'))).abstract_recovery).toBe('needs_pdf')
      expect((await parseResponse('recoverAbstract', 409, recover(paper.revision))).error.code).toBe('pdf_dropped')
    } finally {
      renameSync(original + '.absent', original)
    }
    expect((await parseResponse('recoverAbstract', 409, recover(paper.revision + 1))).error.code).toBe('stale_revision')
    const stamp = instance.db.prepare('SELECT abstract_kind FROM papers WHERE id=?')
    const interrupted = vi.spyOn(Ingest.prototype, 'recoverAbstract').mockImplementationOnce(async () => {
      await parseResponse('dropPdf', 200, request(base + '/pdf', 'DELETE'))
      return { abstract: 'An obsolete result.', abstract_kind: 'explicit' }
    })
    try {
      expect((await parseResponse('recoverAbstract', 409, recover(paper.revision))).error.code).toBe('pdf_dropped')
      expect(stamp.get(paper.id)).toEqual({ abstract_kind: null })
    } finally {
      interrupted.mockRestore()
    }
    expect((await parseResponse('uploadPaper', 200, request('/api/papers', 'POST', pdf()))).paper.pdf_state).toBe('kept')
    const actualRecover = Ingest.prototype.recoverAbstract
    let started!: () => void
    const workerStarted = new Promise<void>(resolve => { started = resolve })
    const launched = vi.spyOn(Ingest.prototype, 'recoverAbstract').mockImplementationOnce(function (this: Ingest, ...args) {
      const result = actualRecover.apply(this, args)
      started()
      return result
    })
    try {
      const recovering = recover(paper.revision)
      await workerStarted
      expect((await parseResponse('dropPdf', 200, request(base + '/pdf', 'DELETE'))).pdf_state).toBe('dropped')
      expect((await parseResponse('recoverAbstract', 409, recovering)).error.code).toBe('pdf_dropped')
      expect(stamp.get(paper.id)).toEqual({ abstract_kind: null })
      expect(readdirSync(join(dir, 'pdfs'))).toEqual([])
    } finally {
      launched.mockRestore()
    }
    expect((await parseResponse('uploadPaper', 200, request('/api/papers', 'POST', pdf()))).paper.pdf_state).toBe('kept')
    const previousPaper = await parseResponse('getPaper', 200, request(base))
    const previousTimeline = await parseResponse('timeline', 200, request(base + '/posts'))
    const previousNotes = await parseResponse('notes', 200, request('/api/notes'))
    const recoveryEvents = events.length
    const recovered = await Promise.all([1, 2].map(() => parseResponse('recoverAbstract', 200, recover(paper.revision))))
    expect(recovered).toEqual([1, 2].map(() => ({ abstract: brief.abstract, abstract_kind: 'explicit' })))
    expect(await parseResponse('getPaper', 200, request(base))).toEqual(previousPaper)
    expect(await parseResponse('timeline', 200, request(base + '/posts'))).toEqual(previousTimeline)
    expect(await parseResponse('notes', 200, request('/api/notes'))).toEqual(previousNotes)
    expect(await parseResponse('paperBrief', 200, request(base + '/brief'))).toEqual(brief)
    expect(events.slice(recoveryEvents)).toMatchObject([{ type: 'paper.updated', data: { paper: previousPaper } }])
    expect((await request(base, 'DELETE')).status).toBe(204)
    for (const table of ['papers', 'posts', 'sections', 'refs', 'paper_batches', 'likes', 'collection_papers', 'collection_posts', 'agent_jobs', 'agent_threads', 'requests', 'notifications']) {
      expect(instance.db.prepare('SELECT count(*) AS count FROM ' + table).get()).toEqual({ count: 0 })
    }
    expect(instance.db.pragma('foreign_key_check')).toEqual([])
    instance.db.exec("INSERT INTO posts_fts(posts_fts,rank) VALUES('integrity-check',1)")
    expect(readdirSync(join(dir, 'pdfs'))).toEqual([])
  } finally {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 25_000)

