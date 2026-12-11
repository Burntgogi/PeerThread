import { setTimeout as pause } from 'node:timers/promises'
import { Agent as PiAgent } from '@earendil-works/pi-agent-core'
import { estimateContextTokens, estimateMessageTokens } from '@earendil-works/pi-ai/utils/estimate'
import type { AgentProfile as Agent, JobError } from '@xpaper/shared'
import type { Connections } from './providers.ts'
import { paperTools } from './tools.ts'

const messages: Record<JobError, string> = {
  timeout: '에이전트 응답 시간이 초과되었습니다.', queue_timeout: '작업이 대기 시간을 초과했습니다.',
  cancelled: '작업을 취소했습니다.', interrupted: '서버를 다시 시작하면서 작업이 중단되었습니다.',
  auth_failed: '모델 서버 인증에 실패했습니다.', connection_failed: '모델 서버에 연결할 수 없습니다.',
  protocol_error: '모델 서버가 올바른 응답을 반환하지 않았습니다.', budget_exceeded: '오늘의 토큰 예산을 초과했습니다.',
  empty_response: '모델이 빈 답변을 반환했습니다.', provider_error: '모델 서버에서 오류가 발생했습니다.',
  runtime_unsupported: '지원하지 않는 에이전트 설정입니다.',
}

export class AgentError extends Error {
  constructor(readonly code: JobError, message = messages[code], readonly usage?: Usage) { super(message) }
}
export function agentError(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted && signal.reason instanceof AgentError) return signal.reason
  return error instanceof AgentError ? error : new AgentError('provider_error')
}

export type AgentPrompt = {
  system: string; request: string; excerpt: string
  sources?: { seq: number; page: number | null }[]
  thread?: { sources: { seq: number; text: string; page?: number | null }[]; keepMax: number; scope?: 'paper' | 'section'; total?: number }
}
export type Usage = { input: number; output: number; cost: number; truncated?: boolean }
type Callbacks = {
  delta: (text: string) => void
  status: (text: string) => void
  onUsage?: (usage: Usage) => void
  tools?: ReturnType<typeof paperTools>
  testing?: boolean
  beforeSend?: () => void
}

export async function streamAgent(profile: Agent, connections: Connections, input: AgentPrompt, signal: AbortSignal,
  { delta, status, onUsage, tools, testing, beforeSend }: Callbacks): Promise<Usage> {
  const usage: Usage = { input: 0, output: 0, cost: 0 }
  if (profile.adapter === 'mock') {
    if (input.thread) {
      status('📄 원문 게시물을 읽는 중')
      const fit = (text: string) => {
        const segments = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), item => item.segment)
        if (segments.length <= input.thread!.keepMax) return text.trim()
        // Cut on a word boundary and mark the cut, instead of ending mid-word.
        const head = segments.slice(0, input.thread!.keepMax - 1).join('')
        const space = head.search(/\s\S*$/u)
        return (space > head.length * 0.6 ? head.slice(0, space) : head).trimEnd() + '…'
      }
      const posts = Array.from({ length: 3 }, (_, i) => {
        const source = input.thread!.sources[i % input.thread!.sources.length]
        const lead = ['(모의) 핵심 주장 · ', '(모의) 원문 근거 · ', '(모의) 다시 읽을 대목 · '][i]
        return { text: fit(lead + source.text), quotes: [source.seq] }
      })
      await pause(profile.config.delay_ms, undefined, { signal })
      delta(JSON.stringify(posts))
      return usage
    }
    if (!testing) status('📄 원문 게시물을 읽는 중')
    const quote = input.excerpt.match(/대상 게시물[^\n]*\n([^\n]+)/u)?.[1]?.slice(0, 140)?.replace(/[*_<>]/gu, '') ?? ''
    // Mock agents answer from a fixed template; say so, so a canned sentence is not read as an AI judgement.
    const reply = !testing && profile.handle === 'advisor'
      ? '(모의 응답 · 실제 AI 아님) 디펜스 연습에서 답변을 평가하려면 실제 모델을 연결해 주세요.'
      : profile.config.text ?? (testing ? '(모의) 연결되었습니다. 실제 AI 답변을 받으려면 연결 메뉴에서 모델을 설정해 주세요.' : '(모의 응답 · 실제 AI 아님) ' + (
      profile.handle === 'critic'
        ? '이 대목의 주장을 평가하려면 비교 기준과 조건을 확인해야 합니다. 인용된 근거가 같은 실험 설정을 사용했는지 살펴보세요. ' + (quote ? '확인할 원문은 “' + quote + '”입니다.' : '')
        : '이 대목에서 소개하는 용어와 조건을 살펴보세요. ' +
          (quote ? '“' + quote + '”의 뜻을 앞뒤 문단과 함께 읽으면 좋습니다. ' : '') +
          '이어지는 문단에서 저자가 이 내용을 어떤 근거로 뒷받침하는지 확인할 수 있습니다.'))
    const source = input.sources?.[0]
    const citation = !testing && profile.config.text === null && source ? ' [#' + source.seq + (source.page ? ', p.' + source.page : '') + ']' : ''
    for (const word of (reply + citation).match(/\S+\s*/gu) ?? []) {
      await pause(profile.config.delay_ms, undefined, { signal })
      delta(word)
    }
    return usage
  }
  const { provider, model: modelId, thinking, max_turns, max_output_tokens } = profile.config
  const { models } = connections
  const local = connections.isLocal(provider)
  if (local && !models.getModel(provider, modelId)) {
    try { await connections.refresh(provider, AbortSignal.any([signal, AbortSignal.timeout(8000)])) }
    catch { signal.throwIfAborted(); throw new AgentError('connection_failed') }
  }
  const found = models.getModel(provider, modelId)
  if (!found) throw new AgentError('provider_error', '공급자 또는 모델을 찾을 수 없습니다.')
  const model = { ...found, maxTokens: Math.min(found.maxTokens, testing ? 32 : max_output_tokens) }
  const check = await models.checkAuth(provider, { signal }).catch(() => undefined)
  signal.throwIfAborted()
  if (!check) throw new AgentError('auth_failed')
  const secrets = new Set<string>()
  const addSecret = (key?: string) => { if (key) secrets.add(key) }
  const rememberCredentials = async () => {
    const credential = await connections.credentials.read(provider, { signal })
    if (credential?.type === 'oauth') {
      addSecret(credential.access)
      addSecret(credential.refresh)
    } else addSecret(credential?.key)
  }
  await rememberCredentials()
  // Resolve any ambient or refreshed token before streaming. The collection applies auth again when dispatching.
  try { addSecret((await models.getAuth(model, { signal }))?.auth.apiKey) }
  catch { signal.throwIfAborted(); throw new AgentError('auth_failed') }
  const output = (value: string, flush = false) => {
    buffer += value
    for (const key of secrets) buffer = buffer.split(key).join('[비공개]')
    let held = 0
    if (!flush) for (const key of secrets) {
      let length = Math.min(key.length - 1, buffer.length)
      while (length > held && !buffer.endsWith(key.slice(0, length))) length--
      held = Math.max(held, length)
    }
    const end = buffer.length - held
    if (end) delta(buffer.slice(0, end))
    buffer = buffer.slice(end)
  }
  let buffer = ''
  let turns = 0
  let requests = 0
  let toolCount = 0
  let inputEstimate = 0
  let lastStop: string | undefined
  let lastHttpStatus: number | undefined
  let announcedThinking = false
  let error: AgentError | undefined
  const pi = new PiAgent({
    initialState: { model, systemPrompt: input.system, thinkingLevel: testing ? 'off' : thinking,
      tools: !testing && profile.config.tools ? tools ?? [] : [] },
    streamFn: (selected, context, options) => {
      signal.throwIfAborted()
      beforeSend?.()
      lastHttpStatus = undefined
      inputEstimate = estimateContextTokens(context).tokens
      return models.streamSimple(selected, context, {
        ...options, maxRetries: 0, maxTokens: model.maxTokens,
        ...(local ? { fetch: connections.localFetch(provider, selected) } : {}),
        onResponse(response) {
          lastHttpStatus = response.status
        },
        async transformHeaders(headers) {
          await rememberCredentials()
          signal.throwIfAborted()
          beforeSend?.()
          for (const [name, value] of Object.entries(headers)) {
            if (typeof value === 'string' && /authorization|api.key|token/iu.test(name)) addSecret(value.replace(/^Bearer\s+/iu, ''))
          }
          return headers
        },
      })
    },
    toolExecution: 'sequential',
    // The last allowed turn goes out without tools so the model must answer from what it has already read,
    // instead of the run ending in a tool call with no reply.
    prepareRequest: ({ context }) => ++requests >= max_turns && context.tools?.length ? { context: { ...context, tools: [] } } : undefined,
    beforeToolCall: async () => turns >= max_turns || ++toolCount > 2 ? { block: true, reason: 'Tool call limit for this turn reached' } : undefined,
    finishTurn: async ({ message }) => {
      const { stopReason, usage: stats } = message
      lastStop = stopReason
      const reported = stats.totalTokens > 0 || stats.input + stats.output + stats.cacheRead + stats.cacheWrite > 0
      if (stopReason !== 'error' || reported) {
        usage.input += reported ? stats.input + stats.cacheRead + stats.cacheWrite : inputEstimate
        usage.output += reported ? stats.output : estimateMessageTokens(message)
        if (check.type !== 'oauth' || !models.getProvider(provider)?.auth.oauth?.isSubscription) usage.cost += stats.cost.total
        onUsage?.({ ...usage })
      }
      if (stopReason === 'error') {
        const detail = message.errorMessage ?? ''
        const spent = usage.input > 0 || usage.output > 0 ? { ...usage } : undefined
        if (lastHttpStatus === 401 || lastHttpStatus === 403 || /\b(?:401|403)\b/u.test(detail)) {
          error = new AgentError('auth_failed', undefined, spent)
        } else if (lastHttpStatus === 429 || /\b429\b|rate.?limit/iu.test(detail)) {
          error = new AgentError('provider_error', '모델 서버 요청 한도(429)에 도달했습니다. 잠시 후 다시 시도해 주세요.', spent)
        } else if (lastHttpStatus !== undefined && lastHttpStatus >= 500) {
          error = new AgentError('provider_error', `모델 서버가 일시적 오류(HTTP ${lastHttpStatus})를 반환했습니다.`, spent)
        } else if (/connect|fetch failed|ECONNREFUSED/iu.test(detail)) {
          error = new AgentError('connection_failed', undefined, spent)
        } else {
          error = new AgentError('provider_error', undefined, spent)
        }
      }
      if (turns >= max_turns) {
        if (stopReason === 'toolUse') error = new AgentError('provider_error', '도구 사용 횟수 한도에 도달했습니다.', usage.input > 0 || usage.output > 0 ? { ...usage } : undefined)
        return { action: 'end' }
      }
    },
  })
  const unsubscribe = pi.subscribe(event => {
    if (event.type === 'turn_start') { turns++; toolCount = 0; announcedThinking = false }
    if (event.type === 'message_update' && (event.assistantMessageEvent.type === 'thinking_start' || event.assistantMessageEvent.type === 'thinking_delta')) {
      if (!announcedThinking && !testing) { announcedThinking = true; status('💭 생각을 정리하는 중') }
    }
    if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') output(event.assistantMessageEvent.delta)
    if (event.type === 'message_end' && event.message.role === 'assistant') output('', true)
  })
  const abort = () => pi.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  try {
    await pi.prompt(JSON.stringify({ question: input.request, quoted_paper_and_conversation: input.thread?.sources ?? input.excerpt }))
    signal.throwIfAborted()
    if (error || pi.state.errorMessage) throw error ?? new AgentError('provider_error')
    // A reply cut by max_output_tokens ends mid-sentence. Ask once, without tools, to finish from the cut.
    if (lastStop === 'length' && !testing && !input.thread) {
      pi.state.tools = []
      await pi.prompt('출력 한도에 닿아 답이 끊겼습니다. 끊긴 지점 바로 다음부터 이어 쓰고, 앞 내용을 반복하지 말고 짧게 마무리하세요.')
      signal.throwIfAborted()
      if (error || pi.state.errorMessage) throw error ?? new AgentError('provider_error')
    }
    if (lastStop === 'length') usage.truncated = true
    return usage
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', abort)
  }
}

// Local and small models wrap the JSON in reasoning, prose or code fences, use slightly different keys,
// or overshoot the length limit. Accept the first JSON array that yields 3–10 usable posts.
function jsonArrays(text: string) {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/giu, '').replace(/\x60{3}(?:json)?/giu, '')
  const found: unknown[] = []
  for (let start = cleaned.indexOf('['); start >= 0 && found.length < 4; start = cleaned.indexOf('[', start + 1)) {
    let depth = 0
    let quoted = false
    for (let index = start; index < cleaned.length; index++) {
      const char = cleaned[index]
      if (quoted) { if (char === '\\') index++; else if (char === '"') quoted = false; continue }
      if (char === '"') quoted = true
      else if (char === '[') depth++
      else if (char === ']' && --depth === 0) {
        try { const value = JSON.parse(cleaned.slice(start, index + 1)); if (Array.isArray(value)) found.push(value) } catch { /* try the next bracket */ }
        break
      }
    }
  }
  return found as unknown[][]
}

function clip(text: string, keepMax: number) {
  const segments = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), item => item.segment)
  if (segments.length <= keepMax) return text
  const head = segments.slice(0, keepMax - 1).join('')
  const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('다. '), head.lastIndexOf('요. '))
  const space = head.search(/\s\S*$/u)
  const cut = stop > head.length * 0.6 ? stop + 1 : space > head.length * 0.6 ? space : head.length
  return head.slice(0, cut).trimEnd() + '…'
}

export function parseThread(text: string, keepMax: number, validQuote: (seq: number) => boolean, fallbackSeq?: number) {
  const parsed = parseThreadPosts(text, keepMax, validQuote)
  // Every agent-thread post must cite an original post: borrow the nearest neighbour's quote, else the thread's first source.
  const fallback = fallbackSeq !== undefined && Number.isSafeInteger(fallbackSeq) && fallbackSeq > 0 && validQuote(fallbackSeq)
    ? fallbackSeq : undefined
  const first = parsed.find(post => post.quotes.length)?.quotes[0] ?? fallback
  if (first === undefined) throw new AgentError('protocol_error', '스레드 게시물에 원문 인용이 없습니다.')
  let last = first
  return parsed.map(post => {
    if (post.quotes.length) last = post.quotes[0]
    return post.quotes.length ? post : { ...post, quotes: [last], issue: post.issue ?? 'missing' as const }
  })
}

function parseThreadPosts(text: string, keepMax: number, validQuote: (seq: number) => boolean) {
  const arrays = jsonArrays(text)
  if (!arrays.length) throw new AgentError('protocol_error', '스레드 응답 형식이 올바르지 않습니다.')
  for (const decoded of arrays) {
    const posts = decoded.flatMap((entry: unknown): { text: string; quotes: number[]; issue?: 'invalid' | 'missing' }[] => {
      if (typeof entry === 'string') return entry.trim() ? [{ text: clip(entry.trim(), keepMax), quotes: [] }] : []
      if (!entry || typeof entry !== 'object') return []
      const record = entry as Record<string, unknown>
      const body = [record.text, record.content, record.post, record.body].find(value => typeof value === 'string') as string | undefined
      if (!body?.trim()) return []
      const raw = [record.quotes, record.quote, record.seq, record.seqs, record.source].find(value => value !== undefined)
      const supplied = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
      const quotes = supplied.map(value => typeof value === 'string' ? Number(value.replace(/^#/u, '')) : value)
        .filter((seq): seq is number => typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0 && validQuote(seq))
      return [{ text: clip(body.trim(), keepMax), quotes: Array.from(new Set(quotes)).slice(0, 5), ...(supplied.length !== quotes.length ? { issue: 'invalid' as const } : {}) }]
    })
    if (posts.length >= 3) return posts.slice(0, 10)
  }
  throw new AgentError('protocol_error', '스레드 게시물이 3개 미만입니다.')
}

