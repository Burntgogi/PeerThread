import type { Handler } from 'hono'
import { routes, type RouteName, type BusinessEvent } from '@xpaper/shared'
import type { z } from 'zod'
import { createHash } from 'node:crypto'

export const now = () => new Date().toISOString()
export const todayDate = () => new Intl.DateTimeFormat('sv-SE').format(new Date())
export class Fault extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) { super(message) }
}
export function missing(): never { throw new Fault(404, 'not_found', '요청한 항목을 찾을 수 없습니다.') }
export function invalid(message = '요청 형식이 올바르지 않습니다.'): never { throw new Fault(400, 'invalid_request', message) }
export function conflict(code: string, message: string): never { throw new Fault(409, code, message) }

type Inputs<N extends RouteName> = {
  [K in 'params' | 'query' | 'body']: z.output<(typeof routes)[N][K]>
}
export function endpoint<N extends RouteName>(key: N, fn: (input: Inputs<N>, context: Parameters<Handler>[0]) => unknown | Promise<unknown>): Handler {
  const spec = routes[key]
  return async c => {
    const queries: Record<string, string> = Object.create(null)
    for (const [name, value] of new URL(c.req.url).searchParams) {
      if (Object.hasOwn(queries, name)) invalid('중복 질의 항목이 있습니다.')
      queries[name] = value
    }
    let body: unknown
    if (spec.mediaType === 'application/json' && c.req.raw.body) {
      const isJson = /^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')
      const reader = c.req.raw.body.getReader()
      const decoder = new TextDecoder()
      let size = 0
      let source = ''
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          if (!value.length) continue
          if (!isJson) { await reader.cancel(); invalid() }
          size += value.length
          if (size > 256 * 1024) {
            await reader.cancel()
            throw new Fault(413, 'body_too_large', '요청 본문이 너무 큽니다.')
          }
          source += decoder.decode(value, { stream: true })
        }
        if (size > 0) body = JSON.parse(source + decoder.decode())
      } catch (error) {
        if (error instanceof Fault) throw error
        invalid()
      } finally {
        reader.releaseLock()
      }
    }
    const params = spec.params.safeParse(c.req.param())
    const query = spec.query.safeParse(queries)
    const payload = spec.mediaType === 'multipart/form-data' ? { success: true as const, data: undefined } : spec.body.safeParse(body)
    if (!params.success || !query.success || !payload.success) invalid()
    const result = await fn({ params: params.data, query: query.data, body: payload.data } as Inputs<N>, c)
    if (result instanceof Response) return result
    const wrapped = result instanceof Outcome ? result : new Outcome(200, result)
    const schema = (spec.responses as Record<number, z.ZodType>)[wrapped.status]
    if (!schema) throw new Error('Undefined response status')
    const data = schema.parse(wrapped.data)
    if (wrapped.status === 204) return new Response(null, { status: 204 })
    return Response.json(data, { status: wrapped.status })
  }
}
export class Outcome {
  constructor(readonly status: number, readonly data?: unknown) {}
}
export type Emit = <T extends BusinessEvent['type']>(type: T, data: Extract<BusinessEvent, {type: T}>['data']) => void
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function cursorValue(cursor: string | undefined, key: unknown): (string | number)[] | undefined {
  if (!cursor) return
  try {
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (decoded.key === digest(key) && Array.isArray(decoded.values) && decoded.values.every((value: unknown) =>
      typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))) return decoded.values
  } catch { /* malformed cursor */ }
  invalid('목록의 다음 위치를 확인할 수 없습니다.')
}

export function paginate<T>(items: T[], limit: number, key: unknown, values: (item: T) => (string | number)[]) {
  const visible = items.slice(0, limit)
  return {
    items: visible,
    next_cursor: items.length > limit
      ? Buffer.from(JSON.stringify({ key: digest(key), values: values(visible.at(-1)!) })).toString('base64url')
      : null,
  }
}

