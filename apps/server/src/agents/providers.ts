import { randomUUID } from 'node:crypto'
import { createProvider, type AuthEvent, type AuthPrompt, type Model, type Provider } from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import type { Hono } from 'hono'
import { LocalProviderUrl, ProviderLogin, routes, type RouteInput } from '@xpaper/shared'
import type { z } from 'zod'
import { all, get, json, run, type DB } from '../db/store.ts'
import { conflict, endpoint, Fault, invalid, missing, Outcome, type Emit } from '../http.ts'
import { FileCredentials } from './credentials.ts'

type Local = Omit<RouteInput<'createLocalProvider', 'body'>, 'api_key' | 'id' | 'api'> & {
  id: string; api: NonNullable<RouteInput<'createLocalProvider', 'body'>['api']>
}
type Frame = z.output<typeof ProviderLogin>
type Login = {
  id: string; provider: string; controller: AbortController; timer: ReturnType<typeof setTimeout>
  frames: Map<Frame['state'], Frame>; input?: (value: string) => void
}
const apiFactories = {
  'openai-completions': openAICompletionsApi, 'openai-responses': openAIResponsesApi, 'anthropic-messages': anthropicMessagesApi,
}
const keyless = 'xpaper-local-no-key'
function canonicalLocalUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/u, '')
  try {
    const parsed = new URL(trimmed)
    const pathname = parsed.pathname.replace(/\/+$/u, '')
    return `${parsed.origin}${pathname}`
  } catch {
    return trimmed
  }
}
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

export class Connections {
  readonly credentials: FileCredentials
  readonly models
  private readonly locals = new Map<string, Local>()
  private readonly logins = new Map<string, Login>()
  private readonly history = new Map<string, Frame>()
  private localWrites: Promise<unknown> = Promise.resolve()

  constructor(root: string, private db: DB, private emit: Emit) {
    this.credentials = new FileCredentials(root)
    this.models = builtinModels({ credentials: this.credentials })
    for (const { spec } of all<{ spec: string }>(db, 'SELECT spec FROM local_providers ORDER BY id')) {
      const local: Local = JSON.parse(spec)
      // Keep legacy entries editable and deletable while disabling connections to insecure URLs.
      if (LocalProviderUrl.safeParse(local.base_url).success) this.register(local)
      else this.locals.set(local.id, local)
    }
  }

  private register(local: Local) {
    const { id, name, api } = local
    const baseUrl = local.base_url
    const provider = createProvider({
      id, name, baseUrl, models: [], api: apiFactories[api](),
      auth: { apiKey: { name: 'API key', resolve: async ({ credential }) => ({
        auth: { apiKey: credential?.key ?? keyless }, source: credential?.key ? 'stored credential' : undefined,
      }) } },
      fetchModels: async ({ signal, credential }) => {
        const key = credential?.type === 'api_key' && credential.key !== keyless ? credential.key : undefined
        const response = await fetch(baseUrl + '/models', {
          signal, redirect: 'error', headers: key ? api === 'anthropic-messages'
            ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: 'Bearer ' + key } : {},
        })
        if (!response.ok || !response.body) {
          await response.body?.cancel()
          throw new Error('Model catalog unavailable')
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let body = ''
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            body += decoder.decode(value, { stream: true })
            if (body.length > 2_000_000) throw new Error('Model catalog too large')
          }
          body += decoder.decode()
        } finally { await reader.cancel().catch(() => {}) }
        // OpenAI-style `{data:[{id}]}` or Codex-catalog-style `{models:[{slug, display_name}]}` (e.g. local model routers).
        const parsed = JSON.parse(body)
        const data: unknown = parsed?.data ?? parsed?.models
        if (!Array.isArray(data)) throw new Error('Invalid model catalog')
        return data.slice(0, 2_000).flatMap((entry): Model<typeof api>[] => {
          const item = typeof entry?.id !== 'string' && typeof entry?.slug === 'string'
            ? { ...entry, id: entry.slug, name: entry.display_name ?? entry.name } : entry
          if (typeof item?.id !== 'string' || item.id.length < 1 || item.id.length > 200 || key && item.id.includes(key)) return []
          return [{
            id: item.id, name: typeof item.name === 'string' && !(key && item.name.includes(key)) ? item.name.slice(0, 200) : item.id,
            provider: id, baseUrl, api, cost, input: ['text'], reasoning: item.reasoning === true,
            contextWindow: Number.isSafeInteger(item.context_window) && item.context_window > 0 ? item.context_window : 32_768,
            maxTokens: Number.isSafeInteger(item.max_output_tokens) && item.max_output_tokens > 0 ? item.max_output_tokens : 4096,
            ...(api === 'openai-completions' ? { compat: {
              supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' as const,
              supportsUsageInStreaming: item.supports_usage_in_streaming !== false,
            } } : {}),
          }]
        })
      },
    })
    this.locals.set(id, local)
    this.models.setProvider(provider)
  }

  isLocal(id: string) { return this.locals.has(id) }

  localFetch(id: string, model: Model<string>): typeof fetch {
    return async (request, init) => {
      const current = this.locals.get(id)
      if (current?.base_url !== model.baseUrl || current.api !== model.api) throw new Error('Provider configuration changed')
      const headers = new Headers(init?.headers ?? (request instanceof Request ? request.headers : undefined))
      if (headers.get('authorization') === 'Bearer ' + keyless) headers.delete('authorization')
      if (headers.get('x-api-key') === keyless) headers.delete('x-api-key')
      return fetch(request, { ...init, headers, redirect: 'error' })
    }
  }

  provider(id: string) { return this.models.getProvider(id) ?? missing() }

  async describe(provider: Provider) {
    const { id, name, auth } = provider
    const local = this.locals.has(id)
    const [check, stored] = await Promise.all([this.models.checkAuth(id).catch(() => undefined), this.credentials.read(id)])
    return {
      id, name, kind: local ? 'local' : 'builtin', auth: { api_key: Boolean(auth.apiKey), oauth: Boolean(auth.oauth?.login) },
      configured: Boolean(check),
      source: check?.type === 'oauth' ? 'oauth' : check && stored?.type === 'api_key' ? 'stored' : check && !local ? 'env' : null,
      type: local && !stored ? null : check?.type ?? null, model_count: this.models.getModels(id).length,
    }
  }

  async refresh(id: string, signal = AbortSignal.timeout(8_000)) {
    const attempt = await this.models.refresh({ providers: [id], force: true, signal })
    if (attempt.aborted || attempt.errors.has(id)) throw new Fault(400, 'connection_failed', '모델 목록을 읽지 못했습니다.')
  }

  async listModels(id: string, refresh: boolean) {
    this.provider(id)
    if (refresh || (this.isLocal(id) && !this.models.getModels(id).length)) await this.refresh(id)
    const items = this.models.getModels(id).map((model, index) => ({ model, index }))
    items.sort((a, b) => {
      const ra = a.model.rank ?? 0
      const rb = b.model.rank ?? 0
      return ra !== rb ? ra - rb : a.index - b.index
    })
    return items.map(({ model }) => ({
      id: model.id, name: model.label ? `${model.name} (${model.label})` : model.name, context_window: model.contextWindow,
      reasoning: model.reasoning, input: model.input.filter(value => value === 'text' || value === 'image'), cost: model.cost,
    }))
  }

  async setKey(id: string, key: string | null) {
    const update = async () => {
      this.provider(id)
      for (const login of this.logins.values()) if (login.provider === id) login.controller.abort()
      if (key === null) await this.models.logout(id)
      else await this.credentials.modify(id, async () => ({ type: 'api_key', key }))
    }
    return this.isLocal(id) ? this.serializeLocal(update) : update()
  }

  async listLocal() { return Promise.all(Array.from(this.locals.values(), local => this.describeLocal(local))) }

  private async describeLocal(local: Local) {
    return { ...local, has_api_key: (await this.credentials.read(local.id))?.type === 'api_key' }
  }

  private serializeLocal<T>(fn: () => Promise<T>) {
    const result = this.localWrites.then(fn)
    this.localWrites = result.catch(() => {})
    return result
  }

  saveLocal(
    input: RouteInput<'patchLocalProvider', 'body'> & { id?: string }, id?: string,
  ) {
    return this.serializeLocal(async () => {
      const prior = id === undefined ? undefined : this.locals.get(id) ?? missing()
      const { api_key, ...fields } = input
      const local = {
        ...prior, ...fields, id: id ?? fields.id ?? 'local-' + randomUUID(),
        api: fields.api ?? prior?.api ?? 'openai-completions',
      } as Local
      if (!prior && (this.locals.has(local.id) || this.models.getProvider(local.id))) {
        conflict('provider_exists', '이미 등록된 공급자 ID입니다.')
      }
      if (!LocalProviderUrl.safeParse(local.base_url).success) invalid('루프백 주소 외의 모델 공급자에는 HTTPS가 필요합니다.')
      local.base_url = local.base_url.replace(/\/+$/u, '')
      const urlChanged = Boolean(prior && canonicalLocalUrl(prior.base_url) !== canonicalLocalUrl(local.base_url))
      // Clear any old credential before updating the DB when the destination URL changes,
      // and persist the new URL in SQLite BEFORE writing a new key so a mid-write crash can never bind a new key to the old URL.
      if (api_key === null || urlChanged) await this.credentials.delete(local.id)
      run(this.db, 'INSERT INTO local_providers VALUES(?,?) ON CONFLICT(id) DO UPDATE SET spec=excluded.spec', local.id, json(local))
      if (api_key !== undefined && api_key !== null) {
        await this.credentials.modify(local.id, async () => ({ type: 'api_key', key: api_key }))
      }
      if (!prior || !this.models.getProvider(local.id) || prior.name !== local.name || prior.api !== local.api || urlChanged || api_key !== undefined) this.register(local)
      return this.describeLocal(local)
    })
  }

  deleteLocal(id: string) {
    return this.serializeLocal(async () => {
      if (!this.locals.has(id)) missing()
      await this.credentials.delete(id)
      run(this.db, 'DELETE FROM local_providers WHERE id=?', id)
      this.locals.delete(id)
      this.models.deleteProvider(id)
    })
  }

  deviceId() {
    const prior = get<{ value: string }>(this.db, "SELECT value FROM settings WHERE key='provider_device_id'")
    if (prior) return prior.value
    const id = randomUUID()
    run(this.db, "INSERT INTO settings VALUES('provider_device_id',?)", id)
    return id
  }

  loginFrames(): Frame[] {
    return [...Array.from(this.logins.values()).flatMap(login => [...login.frames.values()]), ...this.history.values()]
  }

  startLogin(provider: string) {
    if (!this.provider(provider).auth.oauth?.login) throw new Fault(400, 'not_supported', '이 공급자는 OAuth 로그인을 지원하지 않습니다.')
    if (Array.from(this.logins.values()).some(login => login.provider === provider)) conflict('login_active', '이미 로그인 중입니다.')
    const controller = new AbortController()
    const id = randomUUID()
    const timer = setTimeout(() => controller.abort(), 16 * 60_000)
    timer.unref()
    const login: Login = { id, provider, timer, controller, frames: new Map() }
    this.logins.set(id, login)
    setImmediate(() => void this.login(login))
    return { login_id: id }
  }

  private send(login: Login, state: Frame['state'], fields: Partial<Frame> = {}) {
    const frame = { ...fields, login_id: login.id, provider_id: login.provider, state }
    login.frames.set(state, frame)
    this.emit('provider.login', frame)
  }

  private prompt(login: Login, prompt: AuthPrompt) {
    const signal = prompt.signal
      ? AbortSignal.any([login.controller.signal, prompt.signal]) : login.controller.signal
    return new Promise<string>((resolve, reject) => {
      signal.throwIfAborted()
      const cleanup = () => {
        signal.removeEventListener('abort', abort)
        delete login.input
        login.frames.delete('prompt')
      }
      const abort = () => { cleanup(); reject(signal.reason) }
      login.input = value => {
        if (prompt.type === 'select' && !prompt.options.some(option => option.id === value)) {
          throw new Fault(400, 'invalid_request', '로그인 옵션을 확인해 주세요.')
        }
        cleanup()
        resolve(value)
        this.send(login, 'waiting')
      }
      signal.addEventListener('abort', abort, { once: true })
      this.send(login, 'prompt', {
        message: prompt.message, prompt_type: prompt.type,
        ...(prompt.type === 'select' ? { options: [...prompt.options] } : {}),
      })
    })
  }

  private notify(login: Login, event: AuthEvent) {
    if (event.type === 'auth_url') this.send(login, 'open_url', { url: event.url, message: event.instructions })
    else if (event.type === 'device_code') this.send(login, 'device_code', { url: event.verificationUri, user_code: event.userCode })
    else this.send(login, 'waiting')
  }

  private async login(login: Login) {
    let state: 'done' | 'error' = 'error'
    let message: string | undefined
    try {
      this.send(login, 'waiting')
      await this.models.login(login.provider, 'oauth', {
        signal: login.controller.signal, prompt: prompt => this.prompt(login, prompt),
        notify: event => this.notify(login, event),
      }, { getDeviceId: () => this.deviceId(), agentName: 'X_paper' })
      state = 'done'
    } catch {
      message = login.controller.signal.aborted ? '로그인을 취소했거나 시간이 초과되었습니다.' : '공급자 로그인에 실패했습니다.'
    } finally {
      clearTimeout(login.timer)
      this.logins.delete(login.id)
      this.send(login, state, { message })
      this.history.set(login.id, login.frames.get(state)!)
      if (this.history.size > 20) this.history.delete(this.history.keys().next().value!)
    }
  }

  loginInput(id: string, value: string) {
    const login = this.logins.get(id) ?? missing()
    if (!login.input) conflict('login_not_waiting', '현재 로그인이 입력을 기다리지 않습니다.')
    login.input(value)
  }

  cancelLogin(id: string) { (this.logins.get(id) ?? missing()).controller.abort() }
  close() { for (const login of this.logins.values()) login.controller.abort() }
}

export function providerRoutes(app: Hono, connections: Connections) {
  app.get(routes.providers.path, endpoint('providers', async () => ({
    items: await Promise.all(connections.models.getProviders().map(provider => connections.describe(provider))),
  })))
  app.get(routes.providerModels.path, endpoint('providerModels', async ({ params, query }) => ({
    items: await connections.listModels(params.id, query.refresh === '1'),
  })))
  app.put(routes.putProviderKey.path, endpoint('putProviderKey', async ({ params, body }) => {
    const provider = connections.provider(params.id)
    if (!provider.auth.apiKey) throw new Fault(400, 'not_supported', '이 공급자는 API 키를 지원하지 않습니다.')
    await connections.setKey(params.id, body.key)
    return connections.describe(provider)
  }))
  app.delete(routes.deleteProviderCredential.path, endpoint('deleteProviderCredential', async ({ params }) => {
    await connections.setKey(params.id, null)
    return new Outcome(204)
  }))
  app.post(routes.startProviderLogin.path, endpoint('startProviderLogin', ({ params }) => new Outcome(202, connections.startLogin(params.id))))
  app.post(routes.inputProviderLogin.path, endpoint('inputProviderLogin', ({ params, body }) => {
    connections.loginInput(params.login_id, body.value)
    return new Outcome(204)
  }))
  app.delete(routes.cancelProviderLogin.path, endpoint('cancelProviderLogin', ({ params }) => {
    connections.cancelLogin(params.login_id)
    return new Outcome(204)
  }))
  app.get(routes.localProviders.path, endpoint('localProviders', async () => ({ items: await connections.listLocal() })))
  app.post(routes.createLocalProvider.path, endpoint('createLocalProvider', async ({ body }) => new Outcome(201, await connections.saveLocal(body))))
  app.patch(routes.patchLocalProvider.path, endpoint('patchLocalProvider', ({ params, body }) => connections.saveLocal(body, params.id)))
  app.delete(routes.deleteLocalProvider.path, endpoint('deleteLocalProvider', async ({ params }) => {
    await connections.deleteLocal(params.id)
    return new Outcome(204)
  }))
}
