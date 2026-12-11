import { z } from 'zod'
import { ErrorResponse, routes, type Agent, type AgentProfile, type RouteInput, type RouteName, type RouteResponse } from './index.ts'

type HttpRoute = Exclude<RouteName, 'ws'>
type InputKey = 'params' | 'query' | 'body'
type Options<N extends HttpRoute> = {
  [K in InputKey as {} extends RouteInput<N, K> ? never : undefined extends RouteInput<N, K> ? never : K]: RouteInput<N, K>
} & {
  [K in InputKey as {} extends RouteInput<N, K> ? K : undefined extends RouteInput<N, K> ? K : never]?: RouteInput<N, K>
} & { signal?: AbortSignal; headers?: HeadersInit; keepalive?: boolean }
type Status<N extends HttpRoute> = keyof (typeof routes)[N]['responses']
type Presets = RouteResponse<'presets', 200>
type LegacyPresets = Omit<Presets, 'connections'> & { connections: Exclude<Presets['connections'][number], { adapter: 'pi' }>[] }
type LegacyData<N extends HttpRoute, S extends Status<N>> =
  N extends 'agents' ? { items: Agent[] } :
  N extends 'createAgent' | 'patchAgent' ? Agent :
  N extends 'presets' ? LegacyPresets : RouteResponse<N, S>
type Ok<N extends HttpRoute, Legacy extends boolean> = {
  [S in Extract<Status<N>, 200 | 201 | 202 | 204 | 206>]: {
    status: S; data: Legacy extends true ? LegacyData<N, S> : RouteResponse<N, S>; headers: Headers
  }
}[Extract<Status<N>, 200 | 201 | 202 | 204 | 206>]

function legacyAgent(agent: AgentProfile): Agent {
  if (agent.adapter === 'mock') return agent
  return {
    ...agent, adapter: 'llm', config: {
      engine: 'pi', provider: agent.config.provider, model: agent.config.model,
      base_url: null, temperature: 0.3, default_instruction: null,
    },
  }
}

function legacyResponse(route: HttpRoute, data: unknown) {
  if (route === 'agents') return { items: (data as { items: AgentProfile[] }).items.map(legacyAgent) }
  if (route === 'createAgent' || route === 'patchAgent') return legacyAgent(data as AgentProfile)
  if (route === 'presets') {
    const presets = data as Presets
    return { ...presets, connections: presets.connections.filter(item => item.adapter !== 'pi') }
  }
  return data
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string,
    readonly details: Record<string, unknown>, readonly headers: Headers) {
    super(message)
  }
}

function client<Legacy extends boolean>(base: string, fetcher: typeof fetch, legacy: Legacy) {
  return {
    async request<N extends HttpRoute>(name: N, ...args: {} extends Options<N> ? [options?: Options<N>] : [options: Options<N>]): Promise<Ok<N, Legacy>> {
      const options = args[0] as {
        params?: Record<string, string>; query?: Record<string, string | undefined>; body?: unknown
        headers?: HeadersInit; signal?: AbortSignal; keepalive?: boolean
      } | undefined
      const spec = routes[name]
      spec.params.parse(options?.params ?? {})
      spec.query.parse(options?.query ?? {})
      spec.body.parse(options?.body)
      const pathname = spec.path.replace(/:([a-z_]+)/gu, (_, key: string) => encodeURIComponent(options?.params?.[key] ?? ''))
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(options?.query ?? {})) {
        if (value !== undefined) query.append(key, value)
      }
      const headers = new Headers(options?.headers)
      if (spec.method !== 'GET') headers.set('X-XPaper-CSRF', '1')
      let body: BodyInit | undefined
      if (spec.mediaType === 'multipart/form-data') {
        const data = new FormData()
        const values = options!.body as { file: File; collection_id?: string }
        data.set('file', values.file)
        if (values.collection_id !== undefined) data.set('collection_id', values.collection_id)
        headers.delete('content-type')
        body = data
      } else if (options?.body !== undefined) {
        headers.set('Content-Type', 'application/json')
        body = JSON.stringify(options.body)
      }
      const url = base.replace(/\/$/u, '') + pathname + (query.size ? '?' + query : '')
      const response = await fetcher(url, { method: spec.method, headers, body, signal: options?.signal, keepalive: options?.keepalive })
      if (!response.ok) {
        const problem = ErrorResponse.safeParse(await response.json().catch(() => null))
        if (problem.success) {
          const { code, message, details } = problem.data.error
          throw new ApiError(response.status, code, message, details, response.headers)
        }
        throw new ApiError(response.status, response.status === 416 ? 'invalid_range' : 'invalid_response',
          response.status === 416 ? 'PDF의 요청 범위를 확인해 주세요.' : '서버 응답을 읽을 수 없습니다.', {}, response.headers)
      }
      const schema = (spec.responses as Record<number, z.ZodType | 'application/pdf'>)[response.status]
      if (!schema) throw new ApiError(response.status, 'invalid_response', '예상하지 못한 응답입니다.', {}, response.headers)
      const data = schema === 'application/pdf' ? await response.blob() : schema.parse(response.status === 204 ? undefined : await response.json())
      return { status: response.status, data: legacy ? legacyResponse(name, data) : data, headers: response.headers } as Ok<N, Legacy>
    },
  }
}

/** Keeps the M1 web application's agent view buildable during the frontend migration. */
export function createClient(base = '', fetcher: typeof fetch = fetch) { return client(base, fetcher, true) }
export function createRound2Client(base = '', fetcher: typeof fetch = fetch) { return client(base, fetcher, false) }
