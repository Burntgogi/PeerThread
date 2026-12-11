import { expect, test } from 'vitest'
import {
  charLen, routes, fixtureBatch, fixturePaper, fixturePost, fixtureDeletedAgentPost, fixtureJob,
  fixtureError, fixtureEvents, Post, Job, ServerFrame, Ping, AgentPatch,
  fixtureMediaPost, fixtureAgentThread, fixtureProvider, fixtureLoginEvent, fixturePiAgent, createClient, createRound2Client,
} from '../src/index.ts'

test('parses wire fixtures for duplicate, ingest, stored boundaries, empty and error variants', () => {
  expect(routes.uploadPaper.responses[200].parse({ paper: fixturePaper, duplicate: true }).duplicate).toBe(true)
  routes.uploadPaper.responses[202].parse({ paper: { ...fixturePaper, status: 'ingesting', post_count: 0 }, duplicate: false })
  routes.uploadPaper.responses[200].parse({ paper: { ...fixturePaper, status: 'failed', error_code: 'no_text_layer' }, duplicate: true })
  const batch = { ...fixtureBatch, posts: [fixturePost] }
  routes.timeline.responses[200].parse({ revision: 1, batches: [batch], next_cursor: null, revealed_seq: 1 })
  routes.around.responses[200].parse({ revision: 1, batch, target_id: 42, revealed_seq: 1 })
  routes.reveal.responses[200].parse({ revision: 1, posts: [fixturePost], batch: fixtureBatch, revealed_seq: 1, remaining: 0, caught_up: true, next_preview: null })
  routes.reveal.responses[200].parse({ revision: 1, posts: [], batch: null, revealed_seq: 1, remaining: 0, caught_up: true, next_preview: null })
  routes.reveal.responses[409].parse(fixtureError('cursor_conflict', '묶음 경계를 확인해 주세요.'))
  routes.reveal.responses[409].parse(fixtureError('stale_revision', '논문 세대가 변경되었습니다.'))
  routes.cancelJob.responses[200].parse({ ...fixtureJob, status: 'cancelled', partial_text: null, error_code: 'cancelled' })
  routes.retryJob.responses[201].parse({ ...fixtureJob, id: 6, status: 'queued', partial_text: null, last_seq_no: 0 })
  expect(Post.parse(fixtureDeletedAgentPost).agent).toBeNull()
  expect(Job.parse(fixtureJob).last_seq_no).toBe(1)
  expect(fixturePost.char_len).toBe(charLen(fixturePost.text))
  for (const event of fixtureEvents) ServerFrame.parse(event)
  ServerFrame.parse({ type: 'pong' })
  Ping.parse({ type: 'ping' })
})
test('parses Round 2 client responses and media, thread, OAuth fixtures', async () => {
  const api = createRound2Client('', async () => Response.json({ items: [fixtureProvider] }))
  expect((await api.request('providers')).data.items).toEqual([fixtureProvider])
  const profiles = async () => Response.json({ items: [fixturePiAgent] })
  expect((await createRound2Client('', profiles).request('agents')).data.items).toEqual([fixturePiAgent])
  expect((await createClient('', profiles).request('agents')).data.items[0]).toMatchObject({
    adapter: 'llm', config: { engine: 'pi', provider: 'local-fixture', model: 'test-model' },
  })
  expect(Post.parse(fixtureMediaPost)).toMatchObject({ kind: 'media', media: { display: 'crop' } })
  expect(Post.safeParse({ ...fixtureMediaPost, media: undefined }).success).toBe(false)
  expect(ServerFrame.parse(fixtureLoginEvent)).toEqual(fixtureLoginEvent)
  expect(routes.timeline.responses[200].parse({
    revision: 1, batches: [], revealed_seq: 0, next_cursor: null, agent_threads: [fixtureAgentThread],
  }).agent_threads?.[0].posts).toHaveLength(3)
})
test('validates query strings and preserves PATCH omission', () => {
  expect(routes.listPapers.query.parse({ recursive: 'false' })).toMatchObject({ recursive: false, limit: 50 })
  expect(routes.listPapers.query.safeParse({ limit: '1e2' }).success).toBe(false)
  expect(AgentPatch.parse({ avatar: null })).toEqual({ avatar: null })
  expect(charLen('  한   👩‍🔬 ')).toBe(3)
})

test.each([
  ['http://127.0.0.1:11434/v1', true],
  ['http://localhost:11434/v1', true],
  ['http://LOCALHOST:11434/v1', true],
  ['http://[::1]:11434/v1', true],
  ['https://api.example.com/v1', true],
  ['http://example.com/v1', false],
  ['http://localhost.example.com/v1', false],
  ['http://localhoſt:11434/v1', false],
  ['http://127.0.0.2:11434/v1', false],
  ['http://127.1:11434/v1', false],
  ['https://user:secret@api.example.com/v1', false],
  ['https://@api.example.com/v1', false],
  ['http://secret@localhost:11434/v1', false],
  ['ftp://localhost/v1', false],
  ['invalid URL', false],
])('validates model provider URL %s on create and patch', (base_url, allowed) => {
  expect(routes.createLocalProvider.body.safeParse({ name: 'Fixture provider', base_url }).success).toBe(allowed)
  expect(routes.patchLocalProvider.body.safeParse({ base_url }).success).toBe(allowed)
})
