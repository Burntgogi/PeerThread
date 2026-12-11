import {
  ApiError,
  createRound2Client,
  type BusinessEvent,
  type RouteInput,
  type RouteResponse,
  type TimelinePage,
} from '@xpaper/shared'

export const api = createRound2Client()

export type ProviderItem = RouteResponse<'providers', 200>['items'][number]
export type ProviderModelItem = RouteResponse<'providerModels', 200>['items'][number]
export type LocalProviderItem = RouteResponse<'localProviders', 200>['items'][number]
export type LocalProviderCreateInput = RouteInput<'createLocalProvider', 'body'>
export type LocalProviderPatchInput = RouteInput<'patchLocalProvider', 'body'>
export type ProviderLoginEvent = Extract<BusinessEvent, { type: 'provider.login' }>['data']
export type AgentThreadItem = NonNullable<TimelinePage['agent_threads']>[number]
export type AgentThreadKindValue = RouteInput<'createAgentThread', 'body'>['kind']
export type PresetsData = RouteResponse<'presets', 200>

export function formatApiError(err: unknown, fallback = '요청을 처리하지 못했습니다.'): string {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export function isConflictCode(err: unknown, code: string): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === code
}

export function pdfPageUrl(paperId: number, page?: number | null): string {
  return page && page > 0 ? `/api/papers/${paperId}/pdf#page=${page}` : `/api/papers/${paperId}/pdf`
}

export function sendProgressKeepalive(paperId: number, revision: number, readSeq: number, position?: { seq: number; observed_at: number }): void {
  void api
    .request('progress', {
      params: { id: String(paperId) },
      body: { revision, read_seq: readSeq, position },
      keepalive: true,
    })
    .catch(() => {
      // Ignore unload errors
    })
}
