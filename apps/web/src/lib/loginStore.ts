import { create } from 'zustand'
import type { ProviderLoginEvent } from './api'

export interface LoginSession {
  loginId: string
  providerId: string
  state: 'starting' | ProviderLoginEvent['state']
  url?: string
  lastUrl?: string
  userCode?: string
  message?: string
  promptType?: ProviderLoginEvent['prompt_type']
  options?: ProviderLoginEvent['options']
  updatedAt: string
}

export interface LoginReducerState {
  sessions: Record<string, LoginSession>
  activeByProvider: Record<string, string>
}

export const initialLoginState: LoginReducerState = {
  sessions: {},
  activeByProvider: {},
}

/**
 * Pure reducer: register a login_id returned by POST /api/providers/:id/login (202).
 * Because WS `provider.login` events can arrive before the HTTP 202 response,
 * if a session with this login_id already exists, keep its richer WS state.
 */
export function reduceRegisterLogin(
  state: LoginReducerState,
  providerId: string,
  loginId: string,
  ts: string,
): LoginReducerState {
  const existing = state.sessions[loginId]
  const session: LoginSession = existing ?? {
    loginId,
    providerId,
    state: 'starting',
    updatedAt: ts,
  }
  return {
    sessions: {
      ...state.sessions,
      [loginId]: session,
    },
    activeByProvider: {
      ...state.activeByProvider,
      [providerId]: loginId,
    },
  }
}

/**
 * Pure reducer: apply a WS `provider.login` event.
 * Preserves lastUrl when transitioning to waiting/prompt so users can re-open the link if needed,
 * and clears prompt options on non-prompt states.
 */
export function reduceLoginEvent(
  state: LoginReducerState,
  event: ProviderLoginEvent,
  ts: string,
): LoginReducerState {
  const existing = state.sessions[event.login_id]
  const isPrompt = event.state === 'prompt'
  const isTerminal = event.state === 'done' || event.state === 'error'
  const nextUrl = event.url ?? (event.state === 'waiting' ? existing?.url : undefined)
  const nextLastUrl = event.url ?? existing?.lastUrl
  const nextUserCode =
    event.user_code ?? (event.state === 'waiting' ? existing?.userCode : undefined)

  const session: LoginSession = {
    loginId: event.login_id,
    providerId: event.provider_id,
    state: event.state,
    url: isTerminal ? undefined : nextUrl,
    lastUrl: isTerminal ? undefined : nextLastUrl,
    userCode: isTerminal ? undefined : nextUserCode,
    message: event.message,
    promptType: isPrompt ? event.prompt_type : undefined,
    options: isPrompt ? event.options : undefined,
    updatedAt: ts,
  }

  return {
    sessions: {
      ...state.sessions,
      [event.login_id]: session,
    },
    activeByProvider: {
      ...state.activeByProvider,
      [event.provider_id]: event.login_id,
    },
  }
}

/**
 * Pure reducer: dismiss a provider's active login card from the UI.
 */
export function reduceDismissLogin(
  state: LoginReducerState,
  providerId: string,
): LoginReducerState {
  const loginId = state.activeByProvider[providerId]
  if (!loginId) return state
  const nextActive = { ...state.activeByProvider }
  delete nextActive[providerId]
  const nextSessions = { ...state.sessions }
  delete nextSessions[loginId]
  return {
    sessions: nextSessions,
    activeByProvider: nextActive,
  }
}

interface LoginStoreState extends LoginReducerState {
  registerLogin: (providerId: string, loginId: string) => void
  applyEvent: (event: ProviderLoginEvent, ts: string) => void
  dismissProvider: (providerId: string) => void
}

export const useLoginStore = create<LoginStoreState>(set => ({
  ...initialLoginState,
  registerLogin: (providerId, loginId) =>
    set(state => reduceRegisterLogin(state, providerId, loginId, new Date().toISOString())),
  applyEvent: (event, ts) => set(state => reduceLoginEvent(state, event, ts)),
  dismissProvider: providerId => set(state => reduceDismissLogin(state, providerId)),
}))
