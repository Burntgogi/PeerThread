import type { AgentProfile, BusinessEvent, Job, Paper, Post } from './index.ts'

export const fixtureTime = '2026-11-24T05:10:00.000Z'
export const fixturePaper: Paper = {
  id: 12, revision: 1, title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017,
  venue: null, doi: null, arxiv_id: '1706.03762', abstract: null, lang: 'en', page_count: 15,
  status: 'ready', error: null, error_code: null, warnings: [], pdf_state: 'kept', pdf_bytes: 2215244,
  post_count: 1, revealed_seq: 1, read_seq: 0, like_count: 0, reply_count: 0, collection_ids: [],
  tags: [], created_at: fixtureTime, last_opened_at: null, finished_at: null,
}
export const fixturePost: Extract<Post, { author_type: 'paper' }> = {
  id: 42, paper_id: 12, revision: 1, author_type: 'paper', agent: null, kind: 'text', seq: 1,
  text: 'Attention [12].', char_len: 15, source: { page: 3, bbox: [108, 412, 504, 438] },
  section: { id: 1, kind: 'body', title: 'Introduction' }, thread: { id: 1, pos: 1, len: 1 },
  parent_id: null, root_id: null, tags: [], meta: {
    cut_before: false, cut_after: false, overflow: false, math_heavy: false, citations: [{ label: '12', ref_id: null }],
    footnotes: [], figure_label: null, truncated: false, job_id: null, error_code: null,
  },
  status: 'done', liked: false, like_note: null, reply_count: 0, created_at: fixtureTime,
}
export const fixtureDeletedAgentPost: Post = {
  ...fixturePost, id: 44, author_type: 'agent', kind: 'reply', section: null, thread: null, seq: null,
  parent_id: 43, root_id: 42, agent: null, source: null,
}
export const fixtureJob: Job = {
  id: 5, agent_id: 3, paper_id: 12, revision: 1, trigger_post_id: 43, target_post_id: 42, reply_post_id: 44,
  status: 'running', instruction: '설명해 주세요', partial_text: '문맥상 ', last_seq_no: 1,
  error_code: null, error: null, input_tokens: null, output_tokens: null, created_at: fixtureTime,
  started_at: fixtureTime, finished_at: null,
}
export const fixtureEvents = [
  { type: 'paper.updated', ts: fixtureTime, data: { paper: fixturePaper } },
  { type: 'job.delta', ts: fixtureTime, data: { job_id: 5, post_id: 44, revision: 1, seq_no: 2, text: '이 정의는 ' } },
  { type: 'post.updated', ts: fixtureTime, data: { post: fixtureDeletedAgentPost } },
] satisfies BusinessEvent[]
export const fixtureBatch = { first_seq: 1, last_seq: 1 }
export const fixtureError = (code: string, message: string) => ({ error: { code, message, details: {} } })

export const fixtureMediaPost: Post = {
  ...fixturePost, id: 45, seq: 2, kind: 'media', text: 'Figure 1: Attention map. Query Key', char_len: 34,
  media: { type: 'figure', label: 'Figure 1', caption: 'Figure 1: Attention map.', alt_text: 'Query Key',
    page: 3, bbox: [108, 412, 504, 438], display: 'crop' },
  meta: { ...fixturePost.meta, mentioned_by: [42], citations: [] },
}
export const fixtureAgentThread = {
  id: 46, anchor_seq: 1, kind: 'key_points',
  posts: ['Locate the query.', 'Find the matching key.', 'Read the weighted value.'].map((text, i) => ({
    ...fixtureDeletedAgentPost, id: 46 + i, kind: 'agent_thread' as const, text, char_len: text.length, quotes: [1],
    status: 'done' as const, parent_id: i ? 46 : 42,
  })),
} as const
export const fixtureProvider = {
  id: 'local-fixture', name: 'Local fixture', kind: 'local',
  auth: { api_key: true, oauth: false }, configured: true, source: null, type: null, model_count: 1,
} as const
export const fixturePiAgent: AgentProfile = {
  id: 3, handle: 'fixture', display_name: 'Fixture', avatar: null, bio: null,
  system_prompt: '', enabled: true, timeout_s: 120, max_output_tokens: 1024, daily_token_budget: 200000,
  has_api_key: false, created_at: fixtureTime, tokens_used_today: 0,
  adapter: 'pi', config: { provider: 'local-fixture', model: 'test-model', thinking: 'off', tools: true, max_turns: 6, max_output_tokens: 1024 },
}
export const fixtureLoginEvent = {
  type: 'provider.login', ts: fixtureTime,
  data: { login_id: 'bade35c4-5b61-47d5-a7d5-c6f1f7651227', provider_id: 'openai-codex', state: 'prompt',
    prompt_type: 'select', options: [{ id: 'browser', label: 'Browser login' }] },
} satisfies BusinessEvent
