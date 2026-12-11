import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { expect, test } from 'vitest'
import type { BusinessEvent } from '@xpaper/shared'
import { createApp } from '../src/app.ts'
import { FileCredentials } from '../src/agents/credentials.ts'
import { emptyPostMeta, fixtureTime } from '@xpaper/shared'
import Database from 'better-sqlite3'
import { initialMigration } from '../src/db/migration.ts'

test('serializes credential refresh and key writes; list returns metadata only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-credentials-'))
  try {
    const store = new FileCredentials(dir)
    await store.modify('oauth-test', async () => ({ type: 'oauth', access: 'private-access', refresh: 'private-rotating', expires: 1 }))
    const refresh = store.modify('oauth-test', async current => {
      await pause(15)
      expect(current?.type).toBe('oauth')
      return { type: 'oauth', access: 'private-refreshed', refresh: 'private-rotated', expires: 2 }
    })
    const write = store.modify('api-test', async () => ({ type: 'api_key', key: 'private-key' }))
    const rerun = store.modify('oauth-test', async current => {
      expect(current).toMatchObject({ refresh: 'private-rotated', expires: 2 })
      return undefined
    })
    await Promise.all([refresh, write, rerun])
    expect(await store.list()).toEqual([{ providerId: 'oauth-test', type: 'oauth' }, { providerId: 'api-test', type: 'api_key' }])
    expect(JSON.parse(readFileSync(join(dir, 'credentials.json'), 'utf8'))).toMatchObject({
      'oauth-test': { type: 'oauth', access: 'private-refreshed' }, 'api-test': { type: 'api_key', key: 'private-key' },
    })
    await new FileCredentials(dir).delete('oauth-test')
    expect(await new FileCredentials(dir).list()).toEqual([{ providerId: 'api-test', type: 'api_key' }])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('reopens the M1 database and migrates legacy agents using the installed catalog', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-migrate-'))
  let instance: ReturnType<typeof createApp> | undefined
  try {
    const old = new Database(join(dir, 'xpaper.db'))
    try {
      old.exec(initialMigration)
      old.pragma('user_version = 1')
      const save = old.prepare('INSERT INTO agents(handle,spec,created_at) VALUES(?,?,?)')
      save.run('mappable', JSON.stringify({ handle: 'mappable', display_name: 'Builtin', adapter: 'llm',
        max_output_tokens: 256, config: { provider: 'openai', model: 'gpt-4.1-mini' } }), fixtureTime)
      save.run('custom', JSON.stringify({ handle: 'custom', display_name: 'Custom', adapter: 'llm',
        config: { provider: 'openai_compatible', model: 'unlisted', base_url: 'http://127.0.0.1:9999/v1' } }), fixtureTime)
      old.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at) VALUES(?,'M1 paper','ready',0,?)").run('b'.repeat(64), fixtureTime)
    } finally { old.close() }
    instance = createApp({ dataDir: dir })
    expect(instance.db.pragma('user_version', { simple: true })).toBe(9)
    expect(instance.db.prepare('SELECT count(*) FROM detached_records').pluck().get()).toBe(0)
    const response = await instance.app.request('http://127.0.0.1:8787/api/agents', { headers: { host: '127.0.0.1:8787' } })
    expect((await response.json()).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ handle: 'mappable', adapter: 'pi', config: expect.objectContaining({
        provider: 'openai', model: 'gpt-4.1-mini', max_output_tokens: 256,
      }) }),
      expect.objectContaining({ handle: 'custom', adapter: 'mock' }),
    ]))
    expect(instance.db.prepare('SELECT revision FROM papers').get()).toEqual({ revision: 1 })
  } finally {
    instance?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('provider REST, Pi streaming tool round trip and cancellation', async () => {
  const key = 'fixture-secret-value'
  const requests: { url?: string; auth?: string; body?: Record<string, unknown> }[] = []
  let disconnected = false
  const provider = createServer(async (request, response) => {
    const headers = { url: request.url, auth: request.headers.authorization }
    if (request.url === '/v1/models') {
      requests.push(headers)
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: [{ id: 'test-model' }] }))
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    requests.push({ ...headers, body })
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (delta: object, finish_reason: string | null = null) => response.write('data: ' + JSON.stringify({
      id: 'chatcmpl-fixture', created: 1, model: 'test-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 } } : {}),
    }) + '\n\n')
    const user = body.messages.find((message: { role: string }) => message.role === 'user')
    if (user && JSON.stringify(user.content).includes('cancel case')) {
      send({ role: 'assistant', content: '취소 대기 중 ' })
      response.once('close', () => { disconnected = true })
      return
    }
    if (body.tools?.length && !body.messages.some((message: { role: string }) => message.role === 'tool')) {
      send({ role: 'assistant', tool_calls: [{
        index: 0, id: 'call_posts', type: 'function',
        function: { name: 'get_posts', arguments: '{"from_seq":1,"to_seq":2}' },
      }] })
      send({}, 'tool_calls')
    } else {
      send({ role: 'assistant', content: '연결 fixture-secret' })
      send({ content: '-value 확인.' })
      send({}, 'stop')
    }
    response.end('data: [DONE]\n\n')
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const address = provider.address()
  if (!address || typeof address === 'string') throw new Error('Invalid listener')
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-provider-'))
  const events: BusinessEvent[] = []
  let instance: ReturnType<typeof createApp> | undefined
  async function request(path: string, status = 200, method = 'GET', body?: unknown) {
    const response = await instance!.app.request('http://127.0.0.1:8787' + path, {
      method, headers: { host: '127.0.0.1:8787', origin: 'http://localhost:5180',
        'x-xpaper-csrf': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : method === 'GET' ? undefined : new Uint8Array(),
    })
    const raw = await response.text()
    expect(response.status, raw).toBe(status)
    expect(raw).not.toContain(key)
    return raw ? JSON.parse(raw) : undefined
  }
  try {
    instance = createApp({ dataDir: dir, dev: true, onEvent: event => events.push(event) })
    expect((await request('/api/providers')).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'openai', kind: 'builtin', auth: expect.objectContaining({ api_key: true }) }),
      expect.objectContaining({ id: 'openai-codex', auth: expect.objectContaining({ oauth: true }) }),
    ]))
    expect(await request('/api/providers/openai/key', 200, 'PUT', { key })).toMatchObject({ configured: true, source: 'stored', type: 'api_key' })
    await request('/api/providers/openai/credential', 204, 'DELETE')
    const base_url = 'http://127.0.0.1:' + address.port + '/v1'
    const local = await request('/api/local-providers', 201, 'POST', { id: 'fixture-local', name: 'Fixture', base_url, api_key: key })
    expect(local).toEqual({ id: 'fixture-local', name: 'Fixture', base_url, api: 'openai-completions', has_api_key: true })
    expect(await request('/api/local-providers/fixture-local', 200, 'PATCH', { name: 'Updated' })).toMatchObject({ name: 'Updated' })
    expect((await request('/api/providers/fixture-local/models?refresh=1')).items[0]).toMatchObject({ id: 'test-model' })
    instance.close()
    instance = createApp({ dataDir: dir, dev: true, onEvent: event => events.push(event) })
    expect((await request('/api/local-providers')).items[0]).toMatchObject({ name: 'Updated', has_api_key: true })
    const a = await request('/api/agents', 201, 'POST', {
      handle: 'fixture', display_name: 'Fixture', adapter: 'pi', config: { provider: 'fixture-local', model: 'test-model' },
    })
    expect(a).toMatchObject({ has_api_key: true, daily_token_budget: 2_000_000, config: { max_turns: 6 } })
    expect(await request('/api/agents/' + a.id + '/test', 200, 'POST')).toMatchObject({ ok: true, sample: '연결 [비공개] 확인.' })
    expect(requests.every(item => item.auth === 'Bearer ' + key)).toBe(true)
    expect(JSON.stringify(requests.map(item => item.body))).not.toContain(key)
    const db = instance.db
    db.prepare("INSERT INTO papers(id,sha256,title,status,pdf_bytes,created_at,post_count,revealed_seq) VALUES(1,?,'Paper','ready',0,?,2,1)")
      .run('a'.repeat(64), fixtureTime)
    db.prepare("INSERT INTO sections VALUES(1,1,0,1,'Methods','body',1,2)").run()
    const addPost = db.prepare("INSERT INTO posts(id,paper_id,seq,section_id,thread_id,thread_pos,thread_len,author_type,kind,status,text,meta,created_at) VALUES(?,1,?,1,1,?,2,'paper','text','done',?,?,?)")
    addPost.run(1, 1, 1, 'First original post', JSON.stringify(emptyPostMeta), fixtureTime)
    addPost.run(2, 2, 2, 'Unrevealed original post', JSON.stringify(emptyPostMeta), fixtureTime)
    const mention = async (text: string) => (await request('/api/posts/1/replies', 201, 'POST', { request_id: randomUUID(), text })).jobs[0].id as number
    const limited = await request('/api/agents/' + a.id, 200, 'PATCH', { daily_token_budget: 100 })
    expect(limited.daily_token_budget).toBe(100)
    expect(await request('/api/posts/1/replies', 429, 'POST', { request_id: randomUUID(), text: '@fixture tool case' }))
      .toMatchObject({ error: { code: 'budget_exceeded' } })
    await request('/api/agents/' + a.id, 200, 'PATCH', { daily_token_budget: a.daily_token_budget })
    const first = await mention('@fixture tool case')
    await expect.poll(async () => (await request('/api/jobs/' + first)).status).toBe('done')
    const completed = await request('/api/jobs/' + first)
    expect(completed).toMatchObject({ input_tokens: 40, output_tokens: 10, cost: 0 })
    const providerToolResults = JSON.stringify(requests.at(-1)?.body?.messages)
    expect(providerToolResults).toContain('Unrevealed original post')
    expect(providerToolResults).toContain('unrevealed\\":true')
    expect((await request('/api/posts/' + completed.reply_post_id)).text).toBe('연결 [비공개] 확인.')
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'job.status', data: expect.objectContaining({ job_id: first, text: '📄 원문 게시물을 읽는 중' }),
    })]))
    const interrupted = await mention('@fixture cancel case')
    await expect.poll(async () => (await request('/api/jobs/' + interrupted)).last_seq_no).toBeGreaterThan(0)
    expect(await request('/api/jobs/' + interrupted + '/cancel', 200, 'POST')).toMatchObject({ status: 'cancelled', partial_text: null })
    await expect.poll(() => disconnected).toBe(true)
    disconnected = false
    const protectedJob = await mention('@fixture cancel case')
    await expect.poll(async () => (await request('/api/jobs/' + protectedJob)).last_seq_no).toBeGreaterThan(0)
    const dispatched = requests.length
    expect(await request('/api/papers/1', 200, 'PATCH', { ai_policy: 'blocked' })).toMatchObject({ ai_policy: 'blocked' })
    await expect.poll(() => disconnected).toBe(true)
    expect(await request('/api/jobs/' + protectedJob)).toMatchObject({ status: 'cancelled' })
    for (const [path, body] of [
      ['/api/posts/1/replies', { text: '@fixture tool case' }],
      ['/api/papers/1/agent-threads', { kind: 'reproducibility_audit', agent_id: a.id }],
      ['/api/jobs/' + protectedJob + '/retry', {}],
    ] as const) {
      expect(await request(path, 403, 'POST', { ...body, request_id: randomUUID() }))
        .toMatchObject({ error: { code: 'ai_policy_blocked' } })
    }
    expect(requests).toHaveLength(dispatched)
    expect(JSON.stringify(events)).not.toContain(key)
    expect(await request('/api/local-providers/fixture-local', 200, 'PATCH', { api_key: null })).toMatchObject({ has_api_key: false })
    expect((await request('/api/providers')).items.find((item: { id: string }) => item.id === 'fixture-local')).toMatchObject({ configured: true, source: null })
    await request('/api/local-providers/fixture-local', 204, 'DELETE')
    await request('/api/providers/fixture-local/models', 404)
    expect(await request('/api/agents', 400, 'POST', { handle: 'acp', display_name: 'ACP', adapter: 'acp' }))
      .toMatchObject({ error: { code: 'not_supported' } })
  } finally {
    instance?.close()
    provider.closeAllConnections()
    await new Promise<void>(resolve => provider.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
}, 15_000)
