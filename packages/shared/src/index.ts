import { z } from 'zod'
export { postReferences } from './postReferences.ts'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
// Printable ASCII, LF, tab and precomposed Hangul each form a separate grapheme in this alphabet.
export const hasSimpleGraphemes = (text: string) => /^[\t\n\x20-\x7e\uac00-\ud7a3]*$/u.test(text)
export function charLen(text: string) {
  const normalized = text.normalize('NFC').replace(/\s+/gu, ' ').trim()
  if (hasSimpleGraphemes(normalized)) return normalized.length
  let count = 0
  for (const _ of graphemes.segment(normalized)) count++
  return count
}

const id = z.int().positive()
const count = z.int().nonnegative()
const ts = z.iso.datetime()
const nt = z.string().nullable()
const text = z.string()
const bounded = (max: number) => z.string().trim().min(1).max(max)
const integer = (min: number, max = Number.MAX_SAFE_INTEGER) => z.int().min(min).max(max)
const numberQuery = (schema: z.ZodType<number, number>) => z.string().regex(/^\d+$/).transform(Number).pipe(schema)
const qid = numberQuery(id)
const idParams = z.strictObject({ id: qid })
const revision = { revision: id }
const cursor = z.string().min(1).max(2048)
const paged = (limit: number) => ({ cursor: cursor.optional(), limit: numberQuery(integer(1, 100)).prefault(String(limit)) })
const booleanQuery = z.enum(['true', 'false']).transform(value => value === 'true')
const page = <S extends z.ZodType>(schema: S) => z.object({ items: z.array(schema), next_cursor: cursor.nullable() })
const list = <S extends z.ZodType>(schema: S) => z.object({ items: z.array(schema) })
export const ErrorResponse = z.object({ error: z.object({ code: text.regex(/^[a-z][a-z0-9_]*$/), message: text, details: z.record(text, z.unknown()) }) })
export const PaperSummary = z.object({ id, title: text, authors: z.array(text), year: id.nullable(),
  venue: nt.optional(), doi: nt.optional(), arxiv_id: nt.optional(), citekey: text.optional() })
const paperStatus = z.enum(['ingesting', 'ready', 'failed'])
const aiPolicy = z.enum(['allow_configured', 'blocked'])
export const PageRange = z.strictObject({
  start_page: id, end_page: id, start_number: integer(1, 99999), style: z.enum(['decimal', 'roman']),
})
export type PageRange = z.infer<typeof PageRange>
export const Paper = PaperSummary.extend({
  ai_policy: aiPolicy.optional(),
  page_ranges: z.array(PageRange).optional(),
  ...revision, venue: nt, doi: nt, arxiv_id: nt, abstract: nt, lang: z.enum(['ko', 'en']).nullable(),
  resume: z.object({ seq: id, post_id: id, section_title: nt, excerpt: text, page: id.nullable() }).nullable().optional(),
  page_count: count, post_count: count, revealed_seq: count, read_seq: count, status: paperStatus,
  error: nt, error_code: nt, warnings: z.array(text), pdf_state: z.enum(['kept', 'dropped']), pdf_bytes: count,
  like_count: count, reply_count: count, detached_count: count.optional(), collection_ids: z.array(id), tags: z.array(text),
  created_at: ts, last_opened_at: ts.nullable(), finished_at: ts.nullable(),
})
const sectionKind = z.enum(['abstract', 'body', 'appendix'])
export const Section = z.object({ id, ord: count, level: id, title: text, kind: sectionKind, first_seq: count, last_seq: count, post_count: count })
export const Reference = z.object({ id, label: text, text, saved: z.boolean().optional() })
export const Source = z.object({ page: id, page_label: text.optional(), page_label_manual: z.boolean().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable() })
export const Media = Source.extend({
  type: z.enum(['figure', 'table', 'equation']), label: nt, caption: nt, alt_text: text,
  display: z.enum(['crop', 'page']),
}).refine(media => media.display === 'crop' ? media.bbox !== null : media.bbox === null)
export type Media = z.infer<typeof Media>
export const AgentSummary = z.object({ id, handle: text, display_name: text, avatar: nt })
export const PostMeta = z.object({
  cut_before: z.boolean(), cut_after: z.boolean(), overflow: z.boolean(), math_heavy: z.boolean(),
  citations: z.array(z.object({ label: text, ref_id: id.nullable() })),
  footnotes: z.array(text), figure_label: nt, truncated: z.boolean(), job_id: id.nullable(), error_code: nt,
  evidence: z.array(z.object({ seq: id, page: id.nullable() })).optional(),
  evidence_status: z.enum(['valid', 'missing', 'invalid', 'stale']).optional(),
  evidence_issues: z.array(z.enum(['unseen_seq', 'wrong_page', 'missing_page'])).optional(),
  coverage: z.object({ scope: z.enum(['paper', 'section']), sampled: count, total: count, tool_reads: count }).optional(),
  agent_model: text.optional(),
  media_refs: z.array(id).optional(), mentioned_by: z.array(id).optional(),
})
export const emptyPostMeta: z.infer<typeof PostMeta> = {
  cut_before: false, cut_after: false, overflow: false, math_heavy: false, citations: [],
  footnotes: [], figure_label: null, truncated: false, job_id: null, error_code: null,
}
const PostBase = z.object({
  id, paper_id: id, ...revision, text, char_len: count, tags: z.array(text), source: Source.nullable(),
  meta: PostMeta, liked: z.boolean(), like_note: nt, reply_count: count, created_at: ts,
})
const replyFields = { seq: z.null(), section: z.null(), thread: z.null(), source: z.null(), parent_id: id, root_id: id }
export const Post = z.discriminatedUnion('author_type', [
  PostBase.extend({
    author_type: z.literal('paper'), agent: z.null(), kind: z.enum(['text', 'heading', 'equation', 'figure', 'table', 'list', 'code', 'media']),
    media: Media.optional(),
    seq: id, section: Section.pick({ id: true, title: true, kind: true }), thread: z.object({ id, pos: id, len: id }),
    parent_id: z.null(), root_id: z.null(), status: z.literal('done'),
  }),
  PostBase.extend({ ...replyFields, author_type: z.literal('user'), agent: z.null(), kind: z.literal('note'), status: z.literal('done') }),
  PostBase.extend({
    ...replyFields, author_type: z.literal('agent'), agent: AgentSummary.nullable(), kind: z.enum(['reply', 'agent_thread']),
    quotes: z.array(id).min(1).max(5).optional(),
    status: z.enum(['pending', 'streaming', 'done', 'failed']),
  }),
]).superRefine((post, context) => {
  if (post.author_type === 'paper' && (post.kind === 'media') !== Boolean(post.media)) {
    context.addIssue({ code: 'custom', path: ['media'], message: 'A media post requires media' })
  }
  if (post.author_type === 'agent' && post.kind === 'agent_thread' && post.status === 'done' && !post.quotes) {
    context.addIssue({ code: 'custom', path: ['quotes'], message: 'A completed agent thread post requires source quotes' })
  }
})
export const Batch = z.object({ first_seq: id, last_seq: id })
export const AgentThreadKind = z.enum(['key_points', 'section_summary', 'explain_like_student', 'reproducibility_audit'])
export const AgentThread = z.object({ id, anchor_seq: id, kind: AgentThreadKind, posts: z.array(Post).min(1).max(10) })
export type AgentThread = z.infer<typeof AgentThread>
const batchWithPosts = Batch.extend({ posts: z.array(Post) })
export const TimelinePage = z.object({ ...revision, batches: z.array(batchWithPosts), next_cursor: cursor.nullable(), revealed_seq: count,
  agent_threads: z.array(AgentThread).optional(),
})
export const Reveal = z.object({
  ...revision, posts: z.array(Post), batch: Batch.nullable(), revealed_seq: count, remaining: count, caught_up: z.boolean(),
  next_preview: z.object({ section_title: text, figures: count, equations: count }).nullable(),
})
export const Around = z.object({ ...revision, batch: batchWithPosts.nullable(), preview: batchWithPosts.extend({ section: Section.pick({ id: true, title: true, kind: true }).nullable() }).nullable().optional(), target_id: id, revealed_seq: count })
const handle = z.string().regex(/^[a-z0-9_]{2,20}$/i).transform(value => value.toLowerCase())
const baseUrl = z.url({ protocol: /^https?$/ }).refine(value => {
  try {
    const url = new URL(value)
    return !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
})
export const LocalProviderUrl = baseUrl.max(2048).refine(value => {
  const [, scheme, authority] = /^(https?):\/\/([^/\\?#]+)/iu.exec(value.trim()) ?? []
  if (!authority || authority.includes('@')) return false
  if (scheme.toLowerCase() === 'https') return true
  // Check the original host spelling because URL normalizes aliases such as 127.1 to 127.0.0.1.
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i.test(authority)
}, 'HTTPS is required for non-loopback model providers.')
export const MockConfig = z.strictObject({ delay_ms: integer(0, 1000).default(40), text: z.string().max(4000).nullable().default(null) })
// Kept for the M1 web build during the frontend handoff. The server migrates persisted rows and rejects new legacy configurations.
export const LlmConfig = z.strictObject({
  engine: z.enum(['openai', 'pi']).default('openai'), provider: bounded(80).default('openai_compatible'),
  model: bounded(200), base_url: baseUrl.nullable().default(null), temperature: z.number().min(0).max(2).default(0.3),
  default_instruction: bounded(2000).nullable().default(null),
})
const providerId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/)
export const PiConfig = z.strictObject({
  provider: providerId, model: bounded(200),
  thinking: z.enum(['off', 'low', 'medium', 'high']).default('off'),
  tools: z.boolean().default(true), max_turns: integer(1, 12).default(6),
  max_output_tokens: integer(16, 4096).default(1024),
})
const credentialType = z.enum(['api_key', 'oauth'])
export const Provider = z.object({
  id: providerId, name: text, kind: z.enum(['builtin', 'local']),
  auth: z.object({ api_key: z.boolean(), oauth: z.boolean() }),
  configured: z.boolean(), source: z.enum(['stored', 'env', 'oauth']).nullable(),
  type: credentialType.nullable(), model_count: count,
})
export const ProviderModel = z.object({
  id: text, name: text, context_window: id, reasoning: z.boolean(), input: z.array(z.enum(['text', 'image'])),
  cost: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }),
})
const localFields = { name: bounded(100), base_url: baseUrl.max(2048),
  api: z.enum(['openai-completions', 'openai-responses', 'anthropic-messages']) }
const credentialKey = z.string().min(1).max(8192).regex(/^[^\x00-\x1f\x7f]+$/u)
export const LocalProvider = z.object({ id: providerId, ...localFields, has_api_key: z.boolean() })
const localWritableFields = { ...localFields, base_url: LocalProviderUrl }
export const LocalProviderCreate = z.strictObject({ id: providerId.optional(), ...localWritableFields,
  api: localFields.api.default('openai-completions'), api_key: credentialKey.optional() })
export const LocalProviderPatch = z.strictObject({ ...localWritableFields, api_key: credentialKey.nullable() }).partial()
export const ProviderLogin = z.object({
  login_id: z.uuid(), provider_id: providerId,
  state: z.enum(['open_url', 'device_code', 'prompt', 'waiting', 'done', 'error']),
  url: z.url().optional(), user_code: text.optional(), message: text.optional(),
  prompt_type: z.enum(['text', 'secret', 'select', 'manual_code']).optional(),
  options: z.array(z.object({ id: text, label: text, description: text.optional() })).optional(),
})
const agentWritable = z.strictObject({
  handle, display_name: bounded(100), avatar: z.string().max(64).nullable().default(null),
  bio: z.string().max(600).nullable().default(null), system_prompt: z.string().max(4000).default(''),
  enabled: z.boolean().default(true), timeout_s: integer(1, 120).default(120),
  max_output_tokens: integer(16, 4096).default(1024), daily_token_budget: id.default(200000),
  api_key_env: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128).nullable().default(null),
})
const adapter = z.enum(['mock', 'pi', 'llm', 'acp'])
const agentPublic = agentWritable.omit({ api_key_env: true })
const persisted = { id, has_api_key: z.boolean(), created_at: ts, tokens_used_today: count }
export const Agent = z.discriminatedUnion('adapter', [
  agentPublic.extend({ ...persisted, adapter: z.literal('mock'), config: MockConfig }),
  agentPublic.extend({ ...persisted, adapter: z.literal('pi'), config: PiConfig }),
])
const secret = { secret: z.string().min(1).max(8192).nullable().optional() }
export const AgentCreate = z.discriminatedUnion('adapter', [
  agentWritable.extend({ ...secret, adapter: z.literal('mock'), config: MockConfig.default({ delay_ms: 40, text: null }) }),
  agentWritable.extend({ ...secret, adapter: z.literal('llm'), config: LlmConfig }),
  agentWritable.extend({ ...secret, adapter: z.literal('pi'), config: PiConfig }),
  agentWritable.extend({ ...secret, adapter: z.literal('acp'), config: z.unknown().optional() }),
])
// Explicit optional properties preserve omission even when the create schema has defaults.
export const AgentPatch = z.strictObject({
  handle: handle.optional(), display_name: bounded(100).optional(), avatar: z.string().max(64).nullable().optional(),
  bio: z.string().max(600).nullable().optional(), system_prompt: z.string().max(4000).optional(),
  enabled: z.boolean().optional(), timeout_s: integer(1, 120).optional(), max_output_tokens: integer(16, 4096).optional(),
  daily_token_budget: id.optional(), api_key_env: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128).nullable().optional(),
  ...secret, adapter: adapter.optional(), config: z.union([PiConfig, LlmConfig, MockConfig]).optional(),
})
const jobStatus = z.enum(['queued', 'running', 'done', 'failed', 'cancelled', 'timeout'])
export const JobError = z.enum(['timeout', 'queue_timeout', 'cancelled', 'interrupted', 'auth_failed', 'connection_failed', 'protocol_error', 'budget_exceeded', 'empty_response', 'provider_error', 'runtime_unsupported'])
export const JobSummary = z.object({
  id, agent_id: id.nullable(), paper_id: id, ...revision, trigger_post_id: id, target_post_id: id, reply_post_id: id,
  status: jobStatus, instruction: text, error_code: JobError.nullable(), error: nt, input_tokens: count.nullable(),
  output_tokens: count.nullable(), created_at: ts, started_at: ts.nullable(), finished_at: ts.nullable(),
  cost: z.number().nonnegative().nullable().optional(),
})
export const Job = JobSummary.extend({ partial_text: nt, last_seq_no: count })
const collectionKind = z.enum(['project', 'folder', 'list'])
const collectionWrite = z.strictObject({
  name: bounded(200), parent_id: id.nullable().optional(), kind: collectionKind.optional(),
  color: z.string().regex(/^#[\da-f]{6}$/i).nullable().optional(), icon: z.string().max(64).nullable().optional(),
  sort: z.int().optional(),
})
export const Collection = z.object({
  id, name: text, kind: collectionKind, parent_id: id.nullable(), color: nt, icon: nt, sort: z.int(),
  paper_count: count, post_count: count, created_at: ts,
})
export const Notification = z.object({
  id, type: z.enum(['agent_reply', 'agent_failed', 'paper_ready', 'paper_failed']), paper_id: id,
  post_id: id.nullable(), agent: AgentSummary.nullable(), text, read_at: ts.nullable(), created_at: ts,
})
export const Today = z.object({ day: z.iso.date(), likes: count, batches: count })
const timelineSettings = z.strictObject({ batch_size: integer(5, 100), mode: z.enum(['stack', 'append']) })
const shredSettings = z.strictObject({ target: integer(20, 500), min: integer(1, 500), keep_max: integer(20, 800), hard_max: integer(20, 1000) })
const storageSettings = z.strictObject({ keep_pdf: z.boolean() })
export const Settings = z.strictObject({ timeline: timelineSettings, shred: shredSettings, storage: storageSettings })
export const defaultSettings: z.infer<typeof Settings> = {
  timeline: { batch_size: 30, mode: 'stack' }, shred: { target: 120, min: 40, keep_max: 200, hard_max: 280 }, storage: { keep_pdf: true },
}
export const StorageUsage = z.object({ db_bytes: count, wal_bytes: count, shm_bytes: count, pdf_bytes: count, tmp_bytes: count, cache_bytes: count, papers: count, posts: count })
const requestId = { request_id: z.uuid() }
const empty = z.undefined()
const none = z.strictObject({})
const errors = { 400: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 413: ErrorResponse, 429: ErrorResponse, 500: ErrorResponse } as const
const route = <M extends string, P extends string, R extends Record<number, unknown>, S extends Record<string, unknown>>(
  method: M, path: P, responses: R, specs: S,
) => { 
  const defaults = { params: none, query: none, body: empty, mediaType: 'application/json' as const }
  return { method, path, ...defaults, ...specs, responses: { ...errors, ...responses } } as 
    { method: M; path: P; responses: Omit<typeof errors, keyof R> & R } & Omit<typeof defaults, keyof S> & S
}
const paperLink = z.object({ post: Post, paper: PaperSummary })
const noteEntry = z.object({
  key: text, kind: z.enum(['reply', 'like', 'highlight']), text, tags: z.array(text), created_at: ts,
  paper: PaperSummary, quote: text, seq: id.nullable(), page: id.nullable(), post_id: id.nullable(),
  source_post_id: id.nullable().optional(),
  provenance: z.object({
    pdf_sha256: z.string().regex(/^[a-f0-9]{64}$/), revision: id.nullable(),
    pdf_available: z.boolean(), location: z.enum(['linked', 'unconfirmed']),
  }).optional(),
  page_label: nt.optional(), cut_before: z.boolean().optional(), cut_after: z.boolean().optional(),
  page_label_manual: z.boolean().optional(), pdf_page_count: id.optional(),
  review_token: text.optional(),
  citation_review: z.object({ quote: text, end_page: id, end_label: nt, checked_at: ts, printed_range: nt.optional() }).optional(),
  liked_reply: z.object({ text, author_type: z.enum(['user', 'agent']) }).optional(),
  paragraph: z.object({ first_seq: id, last_seq: id, text, post_count: id }).optional(),
})
export const BibliographicRecord = z.object({
  source: z.enum(['crossref', 'arxiv']), title: bounded(500), authors: z.array(bounded(200)).max(100),
  year: integer(1000, 9999).nullable(), venue: nt, doi: nt, arxiv_id: nt,
})
export type BibliographicRecord = z.infer<typeof BibliographicRecord>
const referenceMatch = z.object({ id, title: text, matched_by: z.enum(['doi', 'arxiv', 'title']) })
export type NoteEntry = z.infer<typeof noteEntry>
export const NoteExchange = z.strictObject({
  format: z.literal('xpaper-notes-1'),
  items: z.array(z.strictObject({
    pdf_sha256: z.string().regex(/^[a-f0-9]{64}$/u), page: id.nullable(),
    quote: z.string().min(1).max(2400), note: z.string().max(2000),
  })).min(1).max(25),
})
export type NoteExchange = z.infer<typeof NoteExchange>
const uploadResult = z.object({ paper: Paper, duplicate: z.boolean(), reattached: z.boolean().optional() })
const member = z.strictObject({ item_type: z.enum(['paper', 'post']), item_id: id })
const presetFields = z.object({ id: text, label: text, available: z.boolean() })
export const PresetConnection = z.discriminatedUnion('adapter', [
  presetFields.extend({ adapter: z.literal('mock'), config: MockConfig }),
  presetFields.extend({ adapter: z.literal('llm'), config: LlmConfig }),
  presetFields.extend({ adapter: z.literal('pi'), config: PiConfig.nullable() }),
  presetFields.extend({ adapter: z.literal('acp'), config: z.null() }),
])
const providerParams = z.strictObject({ id: providerId })
const loginParams = z.strictObject({ login_id: z.uuid() })
export const AgentThreadCreate = z.strictObject({ ...requestId, agent_id: id, kind: AgentThreadKind, section_id: id.optional() })
const abstractResult = z.object({ abstract: nt, abstract_kind: z.enum(['explicit', 'inferred', 'none']) })

export const OnboardingState = z.object({
  dismissed: z.boolean(),
  steps: z.object({
    has_paper: z.boolean(),
    has_reading: z.boolean(),
    has_annotation: z.boolean(),
    has_real_ai: z.boolean(),
  }),
})
export const SystemStatus = z.object({
  app_version: text,
  node_version: text,
  pi_version: text,
  instance_id: nt,
  data_dir: text,
  credentials_path: text,
  db_version: count,
  papers_count: count,
  ready_papers_count: count,
  configured_providers: z.array(z.object({
    id: providerId,
    name: text,
    kind: z.enum(['builtin', 'local']),
    source: z.enum(['stored', 'oauth', 'env']).nullable(),
    model_count: count,
  })),
  agents: z.object({
    total: count,
    real: count,
    mock: count,
    missing_model_ids: z.array(id),
  }),
  onboarding: OnboardingState,
})

export const routes = {
  status: route('GET', '/api/status', { 200: SystemStatus }, {}),
  updateOnboarding: route('PUT', '/api/onboarding', { 200: OnboardingState }, {
    body: z.strictObject({ dismissed: z.boolean() }),
  }),
  createSamplePaper: route('POST', '/api/papers/sample', { 200: uploadResult, 202: uploadResult }, {}),
  uploadPaper: route('POST', '/api/papers', { 200: uploadResult, 202: uploadResult }, {
    mediaType: 'multipart/form-data', body: z.strictObject({ file: z.instanceof(File), collection_id: qid.optional() }),
  }),
  listPapers: route('GET', '/api/papers', { 200: page(Paper) }, { query: z.strictObject({
    ...paged(50), collection_id: qid.optional(), recursive: booleanQuery.prefault('true'),
    status: paperStatus.optional(), state: z.enum(['unread', 'reading', 'finished']).optional(), q: bounded(300).optional(),
    sort: z.enum(['recent', 'created', 'title', 'progress']).default('recent'),
  }) }),
  getPaper: route('GET', '/api/papers/:id', { 200: Paper }, { params: idParams }),
  patchPaper: route('PATCH', '/api/papers/:id', { 200: Paper }, { params: idParams, body: z.strictObject({
    title: bounded(500), authors: z.array(bounded(200)).max(100), year: integer(1000, 9999).nullable(),
    venue: nt, doi: nt, arxiv_id: nt, citekey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/), ai_policy: aiPolicy,
    page_ranges: z.array(PageRange).max(24),
  }).partial() }),
  lookupBibliography: route('POST', '/api/bibliography/lookup', { 200: BibliographicRecord }, {
    body: z.strictObject({ identifier: bounded(512) }),
  }),
  deletePaper: route('DELETE', '/api/papers/:id', { 204: empty }, { params: idParams }),
  reanalyzePaper: route('POST', '/api/papers/:id/reanalyze', { 202: Paper }, { params: idParams, body: z.strictObject(revision) }),
  detachedRecords: route('GET', '/api/papers/:id/detached-records', { 200: page(z.object({
    id, revision: id, exact: text, page: id.nullable(), post_text: text, author_type: z.enum(['paper', 'user', 'agent']),
    liked_at: ts.nullable(), like_note: nt, created_at: ts,
    candidates: z.array(z.object({ post_id: id, seq: id, page: id, text, liked: z.boolean(), score: z.number() })).optional(),
  })) }, { params: idParams, query: z.strictObject({ ...paged(50), with_candidates: booleanQuery.optional() }) }),
  reattach: route('POST', '/api/papers/:id/detached-records/:record_id/reattach', { 200: Paper }, {
    params: z.strictObject({ id: qid, record_id: qid }), body: z.strictObject({ ...revision, post_id: id, merge_like: z.boolean().optional() }),
  }),
  dropPdf: route('DELETE', '/api/papers/:id/pdf', { 200: Paper }, { params: idParams }),
  getPdf: route('GET', '/api/papers/:id/pdf', { 200: 'application/pdf', 206: 'application/pdf', 416: empty }, { params: idParams, headers: z.object({ range: text.optional() }) }),
  outline: route('GET', '/api/papers/:id/outline', { 200: z.object({ ...revision, sections: z.array(Section) }) }, { params: idParams }),
  paperBrief: route('GET', '/api/papers/:id/brief', { 200: z.object({
    title: text, abstract: nt, abstract_kind: z.enum(['explicit', 'inferred', 'legacy', 'none']),
    abstract_recovery: z.enum(['available', 'needs_pdf']).nullable(), revision: id,
    conclusion: z.array(z.object({ seq: id, text })), media: z.array(Post),
    artifacts: z.array(z.object({ url: z.url({ protocol: /^https$/u }), seq: id })).max(12),
  }) }, { params: idParams }),
  recoverAbstract: route('POST', '/api/papers/:id/brief/abstract', { 200: abstractResult }, {
    params: idParams, body: z.strictObject(revision),
  }),
  createAgentThread: route('POST', '/api/papers/:id/agent-threads', { 202: z.object({ job: Job, placeholder: Post }) },
    { params: idParams, body: AgentThreadCreate }),
  reference: route('GET', '/api/papers/:id/refs/:ref_id', { 200: Reference }, { params: z.strictObject({ id: qid, ref_id: qid }) }),
  references: route('GET', '/api/papers/:id/refs', { 200: page(z.object({
    label: nt, text, saved: z.boolean(), cited_by: z.array(id).optional(), library_matches: z.array(referenceMatch).optional(),
  })) },
    { params: idParams, query: z.strictObject({ ...paged(50), saved: booleanQuery.optional() }) }),
  saveReference: route('PUT', '/api/papers/:id/reading-list', { 204: empty },
    { params: idParams, body: z.strictObject({ text: text.min(1), saved: z.boolean() }) }),
  readingList: route('GET', '/api/reading-list', { 200: page(z.object({
    id, paper_id: id, title: text, text,
  })) }, { query: z.strictObject(paged(40)) }),
  reveal: route('POST', '/api/papers/:id/reveal', { 200: Reveal }, { params: idParams, body: z.strictObject({ ...revision, after_seq: count, count: integer(5, 100).optional() }) }),
  timeline: route('GET', '/api/papers/:id/posts', { 200: TimelinePage }, { params: idParams, query: z.strictObject({ ...paged(5), revision: qid.optional(), until_seq: qid.optional() }) }),
  around: route('GET', '/api/papers/:id/posts/around', { 200: Around }, { params: idParams, query: z.strictObject({ seq: qid, revision: qid.optional(), include_unrevealed: booleanQuery.prefault('false') }) }),
  progress: route('PUT', '/api/papers/:id/progress', { 200: z.object({ ...revision, read_seq: count, revealed_seq: count, finished: z.boolean(), today: Today }) }, { params: idParams, body: z.strictObject({ ...revision, read_seq: count, position: z.object({ seq: id, observed_at: count }).optional() }) }),
  completion: route('PUT', '/api/papers/:id/completion', { 200: Paper }, { params: idParams, body: z.strictObject({ ...revision, finished: z.boolean() }) }),
  getPost: route('GET', '/api/posts/:id', { 200: Post }, { params: idParams }),
  thread: route('GET', '/api/posts/:id/thread', { 200: z.object({ root: Post, siblings: z.array(Post), replies: z.array(Post) }) }, { params: idParams }),
  reply: route('POST', '/api/posts/:id/replies', { 201: z.object({ post: Post, jobs: z.array(Job), placeholders: z.array(Post) }) }, { params: idParams, body: z.strictObject({ ...requestId, text: bounded(16000).refine(value => charLen(value) <= 2000) }) }),
  deletePost: route('DELETE', '/api/posts/:id', { 204: empty }, { params: idParams }),
  like: route('PUT', '/api/posts/:id/like', { 200: Post }, { params: idParams, body: z.strictObject({ note: z.string().max(2000).nullable().optional() }).optional() }),
  unlike: route('DELETE', '/api/posts/:id/like', { 200: Post }, { params: idParams }),
  likes: route('GET', '/api/likes', { 200: page(paperLink.extend({ liked_at: ts, excerpt: noteEntry.optional() })) }, { query: z.strictObject({
    include_context: booleanQuery.optional(),
    ...paged(30), paper_id: qid.optional(), collection_id: qid.optional(), q: bounded(300).optional(), sort: z.enum(['recent', 'paper']).default('recent'),
  }) }),
  notes: route('GET', '/api/notes', { 200: page(noteEntry) }, { query: z.strictObject({
    include_likes: booleanQuery.optional(), include_context: booleanQuery.optional(),
    ...paged(30), paper_id: qid.optional(), tag: bounded(2000).optional(), q: bounded(300).optional(),
  }) }),
  selectedExcerpts: route('POST', '/api/excerpts', { 200: list(noteEntry).extend({ missing_keys: z.array(text).optional() }) }, {
    body: z.strictObject({ keys: z.array(z.string().regex(/^-?\d{1,16}$/)).min(1).max(100), include_context: z.boolean(), allow_missing: z.boolean().optional() }),
  }),
  reviewCitation: route('PUT', '/api/excerpts/citation-review', { 200: noteEntry }, {
    body: z.strictObject({
      key: z.string().regex(/^-?\d{1,16}$/), token: z.string().length(64),
      review: z.strictObject({ quote: bounded(6000), end_page: id }).nullable(),
    }),
  }),
  importExcerpts: route('POST', '/api/excerpts/import', { 200: z.object({
    token: text, applied: count,
    matches: z.array(z.object({ index: count, paper_id: id.nullable(), seq: id.nullable(),
      status: z.enum(['matched', 'already_present', 'unmatched', 'ambiguous']) })),
  }) }, { body: z.strictObject({ bundle: NoteExchange, confirm: text.optional() }) }),
  collections: route('GET', '/api/collections', { 200: list(Collection) }, {}),
  createCollection: route('POST', '/api/collections', { 201: Collection }, { body: collectionWrite }),
  patchCollection: route('PATCH', '/api/collections/:id', { 200: Collection }, { params: idParams, body: collectionWrite.partial() }),
  deleteCollection: route('DELETE', '/api/collections/:id', { 204: empty }, { params: idParams }),
  addMember: route('PUT', '/api/collections/:id/items', { 204: empty }, { params: idParams, body: member }),
  removeMember: route('DELETE', '/api/collections/:id/items/:item_type/:item_id', { 204: empty }, { params: z.strictObject({ id: qid, item_type: member.shape.item_type, item_id: qid }) }),
  collectionPosts: route('GET', '/api/collections/:id/posts', { 200: page(paperLink.extend({ added_at: ts })) }, { params: idParams, query: z.strictObject(paged(30)) }),
  search: route('GET', '/api/search', { 200: page(paperLink.extend({ snippet: text, unrevealed: z.boolean().optional() })) }, { query: z.strictObject({
    ...paged(20), include_unrevealed: booleanQuery.prefault('false'), q: bounded(300), scope: z.enum(['all', 'liked']).default('all'), paper_id: qid.optional(),
    unit: z.enum(['card', 'paragraph']).default('card'),
  }) }),
  today: route('GET', '/api/stats/today', { 200: Today }, {}),
  notifications: route('GET', '/api/notifications', { 200: page(Notification).extend({ unread_count: count }) }, { query: z.strictObject({
    ...paged(30), unread: booleanQuery.optional(),
  }) }),
  readNotifications: route('POST', '/api/notifications/read', { 200: z.object({ unread_count: count }) }, {
    body: z.union([z.strictObject({ ids: z.array(id).min(1).max(1000) }), z.strictObject({ all: z.literal(true) })]),
  }),
  storage: route('GET', '/api/storage', { 200: StorageUsage }, {}),
  cleanup: route('POST', '/api/storage/cleanup', { 200: StorageUsage }, {
    body: z.strictObject({ old_jobs: z.boolean().optional(), vacuum: z.boolean().optional() }),
  }),
  prepareBackup: route('POST', '/api/library-backup', { 200: z.object({ token: z.uuid() }) }, {
    body: z.strictObject({ include_pdfs: z.boolean() }),
  }),
  downloadBackup: route('GET', '/api/library-backup/:token', { 200: 'application/x-tar' }, {
    params: z.strictObject({ token: z.uuid() }),
  }),
  inspectBackup: route('POST', '/api/library-backup/check', { 200: z.object({
    database_version: id, files: id, includes_pdfs: z.boolean(), restored_path: nt,
  }) }, { mediaType: 'application/x-tar', query: z.strictObject({ restore: booleanQuery.prefault('false') }) }),
  settings: route('GET', '/api/settings', { 200: Settings }, {}),
  updateSettings: route('PUT', '/api/settings', { 200: Settings }, { body: z.strictObject({
    timeline: timelineSettings.partial().optional(), shred: shredSettings.partial().optional(), storage: storageSettings.partial().optional(),
  }) }),
  agents: route('GET', '/api/agents', { 200: list(Agent) }, {}),
  providers: route('GET', '/api/providers', { 200: list(Provider) }, {}),
  providerModels: route('GET', '/api/providers/:id/models', { 200: list(ProviderModel) },
    { params: providerParams, query: z.strictObject({ refresh: z.enum(['0', '1']).optional() }) }),
  putProviderKey: route('PUT', '/api/providers/:id/key', { 200: Provider },
    { params: providerParams, body: z.strictObject({ key: credentialKey }) }),
  deleteProviderCredential: route('DELETE', '/api/providers/:id/credential', { 204: empty }, { params: providerParams }),
  startProviderLogin: route('POST', '/api/providers/:id/login', { 202: ProviderLogin.pick({ login_id: true }) }, { params: providerParams }),
  inputProviderLogin: route('POST', '/api/providers/login/:login_id/input', { 204: empty },
    { params: loginParams, body: z.strictObject({ value: z.string().min(1).max(8192) }) }),
  cancelProviderLogin: route('DELETE', '/api/providers/login/:login_id', { 204: empty }, { params: loginParams }),
  localProviders: route('GET', '/api/local-providers', { 200: list(LocalProvider) }, {}),
  createLocalProvider: route('POST', '/api/local-providers', { 201: LocalProvider }, { body: LocalProviderCreate }),
  patchLocalProvider: route('PATCH', '/api/local-providers/:id', { 200: LocalProvider }, { params: providerParams, body: LocalProviderPatch }),
  deleteLocalProvider: route('DELETE', '/api/local-providers/:id', { 204: empty }, { params: providerParams }),
  presets: route('GET', '/api/agents/presets', { 200: z.object({
    roles: z.array(z.object({ handle, display_name: text, avatar: nt, bio: nt, system_prompt: text, recommended_max_output_tokens: id.optional() })),
    connections: z.array(PresetConnection),
  }) }, {}),
  createAgent: route('POST', '/api/agents', { 201: Agent }, { body: AgentCreate }),
  applyProviderToMock: route('POST', '/api/agents/apply-provider', { 200: z.object({ updated: z.array(Agent) }) }, {
    body: z.strictObject({ provider: providerId, model: text.min(1).max(200) }),
  }),
  patchAgent: route('PATCH', '/api/agents/:id', { 200: Agent }, { params: idParams, body: AgentPatch }),
  deleteAgent: route('DELETE', '/api/agents/:id', { 204: empty }, { params: idParams }),
  testAgent: route('POST', '/api/agents/:id/test', { 200: z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), latency_ms: count, sample: text }),
    z.object({ ok: z.literal(false), error_code: JobError, error: text }),
  ]) }, { params: idParams }),
  jobs: route('GET', '/api/jobs', { 200: page(Job) }, { query: z.strictObject({
    ...paged(30), paper_id: qid.optional(), agent_id: qid.optional(), status: jobStatus.optional(),
  }) }),
  job: route('GET', '/api/jobs/:id', { 200: Job }, { params: idParams }),
  cancelJob: route('POST', '/api/jobs/:id/cancel', { 200: Job }, { params: idParams }),
  retryJob: route('POST', '/api/jobs/:id/retry', { 201: Job }, { params: idParams, body: z.strictObject(requestId) }),
  ws: route('GET', '/api/ws', { 101: empty }, { mediaType: 'websocket' }),
} as const
export const api = routes
export type RouteName = keyof typeof routes
export type RouteInput<N extends RouteName, K extends 'params' | 'query' | 'body'> = z.input<(typeof routes)[N][K]>
export type RouteResponse<N extends RouteName, S extends keyof (typeof routes)[N]['responses']> =
  (typeof routes)[N]['responses'][S] extends z.ZodType ? z.output<(typeof routes)[N]['responses'][S]> :
    (typeof routes)[N]['responses'][S] extends 'application/pdf' ? Blob : never

const event = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), ts, data: z.object(shape) })
export const BusinessEvent = z.discriminatedUnion('type', [
  event('provider.login', ProviderLogin.shape),
  event('paper.ingest', { paper_id: id, ...revision, stage: z.enum(['extract', 'structure', 'shred', 'index']), progress: z.number().min(0).max(1) }),
  event('paper.updated', { paper: Paper }),
  event('job.updated', { job: JobSummary }),
  event('job.delta', { job_id: id, post_id: id, ...revision, seq_no: id, text }),
  event('job.status', { job_id: id, post_id: id, ...revision, text }),
  event('post.created', { post: Post }), event('post.updated', { post: Post }),
  event('post.deleted', { post_id: id, root_id: id, paper_id: id, ...revision }),
  event('notification.created', { notification: Notification, unread_count: count }),
])
export const Ping = z.strictObject({ type: z.literal('ping') })
export const Pong = z.strictObject({ type: z.literal('pong') })
export const ServerFrame = z.union([BusinessEvent, Pong])
export type BusinessEvent = z.infer<typeof BusinessEvent>
export type Paper = z.infer<typeof Paper>
export type PaperSummary = z.infer<typeof PaperSummary>
export type Post = z.infer<typeof Post>
export type PostMeta = z.infer<typeof PostMeta>
export type Source = z.infer<typeof Source>
export type Section = z.infer<typeof Section>
export type Reference = z.infer<typeof Reference>
export type Batch = z.infer<typeof Batch>
export type TimelinePage = z.infer<typeof TimelinePage>
export type Today = z.infer<typeof Today>
export type Settings = z.infer<typeof Settings>
export type OnboardingState = z.infer<typeof OnboardingState>
export type SystemStatus = z.infer<typeof SystemStatus>
export type AgentProfile = z.infer<typeof Agent>
export const threadSampleLimit = 15
export const threadExcerptLength = 200
export function agentModelLabel(profile: AgentProfile) {
  return profile.adapter === 'mock' ? '모의 응답' : profile.config.provider + '/' + profile.config.model
}
/** @deprecated The M1 client view. Use AgentProfile with createRound2Client. */
export type Agent = Extract<AgentProfile, { adapter: 'mock' }> |
  (Omit<Extract<AgentProfile, { adapter: 'pi' }>, 'adapter' | 'config'> & { adapter: 'llm'; config: z.infer<typeof LlmConfig> })
export type AgentCreate = z.infer<typeof AgentCreate>
export type AgentPatch = z.infer<typeof AgentPatch>
export type AgentSummary = z.infer<typeof AgentSummary>
export type Collection = z.infer<typeof Collection>
export type Notification = z.infer<typeof Notification>
export type Job = z.infer<typeof Job>
export type JobSummary = z.infer<typeof JobSummary>
export type JobError = z.infer<typeof JobError>
export * from './fixtures.ts'




export { createClient, createRound2Client, ApiError } from './client.ts'

export { readCsl } from './csl.ts'
