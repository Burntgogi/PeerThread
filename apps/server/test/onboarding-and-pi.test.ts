import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { emptyPostMeta, fixtureTime } from '@xpaper/shared'
import { createApp } from '../src/app.ts'
import { DataDirLockError } from '../src/ingest/lock.ts'

function makeRequester(instance: ReturnType<typeof createApp>) {
  return async function request(path: string, status = 200, method = 'GET', body?: unknown) {
    const response = await instance.app.request('http://127.0.0.1:8787' + path, {
      method,
      headers: {
        host: '127.0.0.1:8787',
        origin: 'http://localhost:5180',
        'x-xpaper-csrf': '1',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : method === 'GET' ? undefined : new Uint8Array(),
    })
    const raw = await response.text()
    expect(response.status, raw).toBe(status)
    return raw ? JSON.parse(raw) : undefined
  }
}

test('data directory lock prevents concurrent instances and cleans up stale locks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-lock-'))
  let first: ReturnType<typeof createApp> | undefined
  let reopened: ReturnType<typeof createApp> | undefined
  try {
    // Stale lock with a dead PID should be cleaned up automatically
    writeFileSync(join(dir, '.xpaper.lock'), JSON.stringify({ pid: 999_999_999, port: 8787, started_at: fixtureTime }))
    first = createApp({ dataDir: dir, lock: true })
    // Second instance targeting the same dataDir must be rejected before touching SQLite
    expect(() => createApp({ dataDir: dir, lock: true })).toThrow(DataDirLockError)
    first.close()
    first = undefined
    reopened = createApp({ dataDir: dir, lock: true })
    expect(reopened.db.pragma('user_version', { simple: true })).toBe(9)
  } finally {
    first?.close()
    reopened?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('changing local provider base_url invalidates existing API key unless replaced', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-url-key-'))
  let instance: ReturnType<typeof createApp> | undefined
  try {
    instance = createApp({ dataDir: dir, dev: true })
    const request = makeRequester(instance)
    const created = await request('/api/local-providers', 201, 'POST', {
      id: 'local-safe',
      name: 'Local A',
      base_url: 'http://127.0.0.1:11434/v1',
      api_key: 'secret-token-a',
    })
    expect(created.has_api_key).toBe(true)

    // Renaming without changing base_url preserves the key
    const renamed = await request('/api/local-providers/local-safe', 200, 'PATCH', { name: 'Local A2' })
    expect(renamed.has_api_key).toBe(true)

    // Equivalent canonical URL (uppercase host / trailing slash) preserves the key
    const canonicalSame = await request('/api/local-providers/local-safe', 200, 'PATCH', {
      base_url: 'HTTP://127.0.0.1:11434/v1/',
    })
    expect(canonicalSame.has_api_key).toBe(true)

    // Changing base_url without sending a new api_key clears the old key to prevent leakage
    const moved = await request('/api/local-providers/local-safe', 200, 'PATCH', {
      base_url: 'http://127.0.0.1:11435/v1',
    })
    expect(moved.has_api_key).toBe(false)

    // Explicitly providing a new key along with a URL change saves the new key
    const movedWithNewKey = await request('/api/local-providers/local-safe', 200, 'PATCH', {
      base_url: 'http://127.0.0.1:11436/v1',
      api_key: 'secret-token-b',
    })
    expect(movedWithNewKey.has_api_key).toBe(true)
  } finally {
    instance?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('stored non-loopback HTTP providers stay disabled until their URL is repaired', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xpaper-insecure-provider-'))
  const id = 'local-legacy'
  const path = '/api/local-providers/' + id
  let instance: ReturnType<typeof createApp> | undefined
  try {
    instance = createApp({ dataDir: dir, dev: true })
    const legacy = { id, name: 'Legacy provider', api: 'openai-completions', base_url: 'http://example.com/v1' }
    instance.db.prepare('INSERT INTO local_providers VALUES (?, ?)').run(id, JSON.stringify(legacy))
    writeFileSync(join(dir, 'credentials.json'), JSON.stringify({ [id]: { type: 'api_key', key: 'fixture-key' } }))
    instance.close()

    instance = createApp({ dataDir: dir, dev: true })
    const request = makeRequester(instance)
    const listed = await request('/api/local-providers')
    expect(listed.items).toContainEqual({ ...legacy, has_api_key: true })
    await request(`/api/providers/${id}/models?refresh=1`, 404)
    await request('/api/local-providers', 409, 'POST', { id, name: legacy.name, base_url: 'https://api.example.com/v1' })
    await request(path, 400, 'PATCH', { api_key: 'replacement-key' })

    const repaired = await request(path, 200, 'PATCH', { base_url: 'https://api.example.com/v1' })
    expect(repaired).toMatchObject({ base_url: 'https://api.example.com/v1', has_api_key: false })
    const providers = await request('/api/providers')
    expect(providers.items).toContainEqual(expect.objectContaining({ id, kind: 'local' }))
  } finally {
    instance?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('failed Pi request (HTTP 401 via onResponse) maps to auth_failed and charges 0 tokens', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'auth-test-model' }] }))
      return
    }
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'Invalid credentials' } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Invalid listener')

  const dir = mkdtempSync(join(tmpdir(), 'xpaper-auth-budget-'))
  let instance: ReturnType<typeof createApp> | undefined
  try {
    instance = createApp({ dataDir: dir, dev: true })
    const request = makeRequester(instance)
    await request('/api/local-providers', 201, 'POST', {
      id: 'bad-auth-local',
      name: 'Bad Auth',
      base_url: `http://127.0.0.1:${address.port}/v1`,
      api_key: 'wrong-key',
    })
    await request('/api/providers/bad-auth-local/models?refresh=1')
    const agent = await request('/api/agents', 201, 'POST', {
      handle: 'badauth',
      display_name: 'BadAuth',
      adapter: 'pi',
      config: { provider: 'bad-auth-local', model: 'auth-test-model' },
    })

    const db = instance.db
    db.prepare("INSERT INTO papers(id,sha256,title,status,pdf_bytes,created_at,post_count,revealed_seq) VALUES(1,?,'Paper','ready',0,?,1,1)")
      .run('c'.repeat(64), fixtureTime)
    db.prepare("INSERT INTO sections VALUES(1,1,0,1,'Intro','body',1,1)").run()
    db.prepare("INSERT INTO posts(id,paper_id,seq,section_id,thread_id,thread_pos,thread_len,author_type,kind,status,text,meta,created_at) VALUES(1,1,1,1,1,1,1,'paper','text','done','Sample text',?,?)")
      .run(JSON.stringify(emptyPostMeta), fixtureTime)

    const reply = await request('/api/posts/1/replies', 201, 'POST', {
      request_id: randomUUID(),
      text: '@badauth 설명해줘',
    })
    const jobId = reply.jobs[0].id as number

    let job = await request('/api/jobs/' + jobId)
    for (let i = 0; i < 60 && (job.status === 'queued' || job.status === 'running'); i++) {
      await pause(50)
      job = await request('/api/jobs/' + jobId)
    }
    expect(job.status).toBe('failed')
    expect(job.error_code).toBe('auth_failed')
    expect(job.input_tokens).toBe(0)
    expect(job.output_tokens).toBe(0)
    const usageRow = db.prepare('SELECT sum(tokens) AS total FROM agent_usage WHERE agent_id=?').get(agent.id) as { total: number | null }
    expect(usageRow.total ?? 0).toBe(0)
  } finally {
    instance?.close()
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 15_000)

test('onboarding status, sample guide PDF ingest, mock-to-real apply, and doctor CLI work end-to-end', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'onboarding-model', name: 'Onboarding Model' }] }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Invalid listener')

  const dir = mkdtempSync(join(tmpdir(), 'xpaper-onboarding-'))
  let instance: ReturnType<typeof createApp> | undefined
  try {
    instance = createApp({ dataDir: dir, dev: true })
    const request = makeRequester(instance)

    const initialStatus = await request('/api/status')
    expect(initialStatus.pi_version).toBe('1.9.1')
    expect(initialStatus.papers_count).toBe(0)
    expect(initialStatus.agents.mock).toBe(2)
    expect(initialStatus.onboarding.dismissed).toBe(false)
    expect(initialStatus.onboarding.steps.has_paper).toBe(false)

    // 1-click CC0 sample guide PDF
    const sample = await request('/api/papers/sample', 202, 'POST')
    expect(sample.duplicate).toBe(false)
    let paper = sample.paper
    for (let i = 0; i < 120 && paper.status === 'ingesting'; i++) {
      await pause(50)
      paper = await request('/api/papers/' + paper.id)
    }
    expect(paper.status).toBe('ready')
    expect(paper.post_count).toBeGreaterThan(5)

    // Calling sample endpoint again is idempotent
    const sampleAgain = await request('/api/papers/sample', 200, 'POST')
    expect(sampleAgain.duplicate).toBe(true)
    expect(sampleAgain.paper.id).toBe(paper.id)

    // Connect a local provider and apply it to default mock agents in one click
    // Also create a custom user practice mock agent to confirm apply-provider leaves user mocks untouched
    const customMock = await request('/api/agents', 201, 'POST', {
      handle: 'mypractice',
      display_name: 'My Practice Mock',
      adapter: 'mock',
    })
    expect(customMock.adapter).toBe('mock')

    await request('/api/local-providers', 201, 'POST', {
      id: 'local-onboard',
      name: 'Local Onboard',
      base_url: `http://127.0.0.1:${address.port}/v1`,
    })
    await request('/api/providers/local-onboard/models?refresh=1')
    const applied = await request('/api/agents/apply-provider', 200, 'POST', {
      provider: 'local-onboard',
      model: 'onboarding-model',
    })
    expect(applied.updated).toHaveLength(2)
    expect(applied.updated.map((a: { handle: string }) => a.handle).sort()).toEqual(['critic', 'summarizer'])
    expect(applied.updated.every((a: { adapter: string }) => a.adapter === 'pi')).toBe(true)
    const allAgents = (await request('/api/agents')).items as Array<{ handle: string; adapter: string }>
    expect(allAgents.find(a => a.handle === 'mypractice')?.adapter).toBe('mock')

    const updatedOnboarding = await request('/api/onboarding', 200, 'PUT', { dismissed: true })
    expect(updatedOnboarding.dismissed).toBe(true)
    expect(updatedOnboarding.steps.has_paper).toBe(true)
    expect(updatedOnboarding.steps.has_real_ai).toBe(true)

    // Verify CLI doctor script returns structured JSON check result
    const { stdout: doctorOut } = await promisify(execFile)(process.execPath, [resolve('scripts/doctor.mjs'), '--json'], {
      env: { ...process.env, XPAPER_DATA_DIR: dir, XPAPER_PORT: '18789' },
      encoding: 'utf8',
    })
    const doctor = JSON.parse(doctorOut)
    expect(doctor.ok).toBe(true)
    expect(doctor.checks.find((c: { id: string }) => c.id === 'pi').detail).toContain('1.9.1')
    expect(doctor.checks.find((c: { id: string }) => c.id === 'sqlite').status).toBe('ok')
  } finally {
    instance?.close()
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 20_000)

test('agent-delegated onboard CLI connects local AI safely via key file, rejects raw --api-key, and verifies readiness', async () => {
  const secret = 'agent-file-secret-123'
  const seenAuth: Array<string | undefined> = []
  const providerServer = createServer(async (req, res) => {
    seenAuth.push(req.headers.authorization)
    if (req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'cli-test-model', name: 'CLI Test Model' }] }))
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: ' + JSON.stringify({
      id: 'cmpl-cli', created: 1, model: 'cli-test-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', content: '에이전트 온보딩 연결 확인.' }, finish_reason: null }],
    }) + '\n\n')
    res.write('data: ' + JSON.stringify({
      id: 'cmpl-cli', created: 1, model: 'cli-test-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }) + '\n\n')
    res.end('data: [DONE]\n\n')
  })
  providerServer.listen(0, '127.0.0.1')
  await once(providerServer, 'listening')
  const address = providerServer.address()
  if (!address || typeof address === 'string') throw new Error('Invalid listener')

  const dir = mkdtempSync(join(tmpdir(), 'xpaper-onboard-cli-'))
  const keyFile = join(dir, 'tmp.key')
  writeFileSync(keyFile, secret + '\n', 'utf8')
  const tsxCli = resolve('node_modules/tsx/dist/cli.mjs')
  const env = { ...process.env, XPAPER_DATA_DIR: dir, XPAPER_PORT: '18791' }
  const execFileAsync = promisify(execFile)
  const runOnboard = async (args: string[]) => {
    const { stdout } = await execFileAsync(process.execPath, [tsxCli, resolve('scripts/onboard.ts'), ...args], { env, encoding: 'utf8' })
    return JSON.parse(stdout)
  }

  try {
    // Reject raw --api-key on CLI to prevent secret leakage into shell/agent logs
    let rejectedRawKey = false
    try {
      await execFileAsync(process.execPath, [
        tsxCli, resolve('scripts/onboard.ts'),
        'connect-provider', '--provider', 'openai', '--api-key', 'should-fail',
      ], { env, encoding: 'utf8' })
    } catch {
      rejectedRawKey = true
    }
    expect(rejectedRawKey).toBe(true)

    const connected = await runOnboard([
      'connect-local',
      '--name', 'CLI Local',
      '--url', `http://127.0.0.1:${address.port}/v1`,
      '--api-key-file', keyFile,
      '--apply-defaults',
      '--test',
      '--json',
    ])
    expect(connected.ok).toBe(true)
    expect(connected.selected_model).toBe('cli-test-model')
    expect(connected.applied_agents).toEqual(['@summarizer', '@critic'])
    expect(connected.test.ok).toBe(true)
    expect(seenAuth.every(a => a === `Bearer ${secret}`)).toBe(true)

    const sample = await runOnboard(['sample', '--json'])
    expect(sample.ok).toBe(true)
    expect(sample.paper.status).toBe('ready')

    const oauth = await runOnboard(['oauth-guide', '--provider', 'openai-codex', '--json'])
    expect(oauth.ok).toBe(true)
    expect(oauth.requires_browser_login).toBe(true)

    const verified = await runOnboard(['verify', '--json'])
    expect(verified.ready).toBe(true)
    expect(verified.pi_version).toBe('1.9.1')
    expect(verified.live_agent_test.ok).toBe(true)
  } finally {
    providerServer.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
