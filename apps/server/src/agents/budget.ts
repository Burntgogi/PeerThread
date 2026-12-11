import { AgentCreate, type AgentProfile as Agent } from '@xpaper/shared'
import { json, row, tokensUsed, type DB } from '../db/store.ts'
import { Fault } from '../http.ts'
import type { AgentPrompt } from './adapters.ts'

export const defaultBudget = AgentCreate.options[0].shape.daily_token_budget.parse(undefined)
export const localBudget = defaultBudget * 10
export type Plan = { agent: Agent; prompt: AgentPrompt; reserved: number }

export function reserve(db: DB, plans: Plan[]) {
  if (!plans.length) return
  const queued = row(db, "SELECT count(*) AS total FROM agent_jobs WHERE status='queued'").total
  if (queued + plans.length > 20) throw new Fault(429, 'queue_full', '에이전트 대기열이 가득 찼습니다.')
  for (const plan of plans) {
    if (tokensUsed(db, plan.agent.id) + plan.reserved > plan.agent.daily_token_budget) throw new Fault(429, 'budget_exceeded', '오늘의 토큰 예산을 초과했습니다.')
  }
}

export function reservePrompt(a: Agent, prompt: AgentPrompt): Plan {
  const turns = a.adapter === 'pi' && a.config.tools ? a.config.max_turns : 1
  const output = a.adapter === 'pi' ? a.config.max_output_tokens : a.max_output_tokens
  const reserved = a.adapter === 'mock' ? 0 : turns * (Buffer.byteLength(json(prompt)) + 256 + output) + (turns - 1) * 6400
  return { agent: a, prompt, reserved }
}

