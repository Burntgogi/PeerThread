import { checkReplyEvidence, type EvidenceCheck } from './evidence.ts'
import { buildPrompt, buildThreadPrompt, mockConfig, roles, type ThreadRequest } from './prompts.ts'
import { defaultBudget, localBudget, reserve, reservePrompt, type Plan } from './budget.ts'
import { AgentCreate, agentModelLabel, emptyPostMeta, type AgentProfile as Agent, type AgentCreate as AgentInput, type Job, type PostMeta } from '@xpaper/shared'
import { AgentError, agentError, parseThread, streamAgent, type AgentPrompt, type Usage } from './adapters.ts'
import type { Connections } from './providers.ts'
import { paperTools } from './tools.ts'
import {
  agent, all, get, insert, jobSummary, json, notify, parse, post, posts, row, run, type DB, type Row,
} from '../db/store.ts'
import { conflict, digest, Fault, invalid, now, todayDate, type Emit } from '../http.ts'

const mentions = /(?<![\p{L}\p{N}_@])@([a-z0-9_]{2,20})(?![\p{L}\p{N}_])/giu
const active = "status IN ('queued','running')"
const queueWaitMs = 5 * 60_000
const limit = 4000
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
type Live = { agentId: number; controller: AbortController; text: string; seq: number; truncated: boolean; usage?: Usage }

export class Agents {
  private live = new Map<number, Live>()
  private stopped = false
  private timer: ReturnType<typeof setInterval>

  constructor(private db: DB, private connections: Connections, private emit: Emit) {
    db.transaction(() => {
      if (!get(db, "SELECT 1 FROM settings WHERE key='seed_agents'")) {
        for (const role of roles.filter(role => role.handle === 'summarizer' || role.handle === 'critic')) {
          const spec = AgentCreate.parse({ ...role, adapter: 'mock' })
          insert(db, 'INSERT INTO agents(handle,spec,created_at) VALUES(?,?,?)', role.handle, json(spec), now())
        }
        run(db, "INSERT INTO settings(key,value) VALUES('seed_agents','true')")
      }
      for (const item of all(db, "SELECT id,spec FROM agents WHERE json_extract(spec,'$.adapter')='llm'")) {
        const { config, api_key_env: _legacyEnv, ...legacy } = JSON.parse(item.spec)
        const { provider, model, base_url } = config
        const builtin = provider === 'openai_compatible' ? 'openai' : provider
        const match = this.connections.models.getModel(builtin, model)
        const mappable = match && (!base_url || base_url.replace(/\/+$/u, '') === match.baseUrl.replace(/\/+$/u, ''))
        const migrated = mappable ? { adapter: 'pi', config: {
          provider: builtin, model, max_output_tokens: legacy.max_output_tokens,
        } } : { adapter: 'mock', config: mockConfig }
        run(db, 'UPDATE agents SET spec=? WHERE id=?', json(AgentCreate.parse({ ...legacy, ...migrated })), item.id)
      }
      if (!get(db, "SELECT 1 FROM settings WHERE key='local_budget_v1'")) {
        for (const item of all(db, "SELECT id,spec FROM agents WHERE json_extract(spec,'$.adapter')='pi'")) {
          const spec = JSON.parse(item.spec)
          if (this.connections.isLocal(spec.config.provider) && spec.daily_token_budget === defaultBudget) {
            run(db, 'UPDATE agents SET spec=? WHERE id=?', json({ ...spec, daily_token_budget: localBudget }), item.id)
          }
        }
        run(db, "INSERT INTO settings(key,value) VALUES('local_budget_v1','true')")
      }
      for (const job of all(db, 'SELECT id FROM agent_jobs WHERE ' + active)) this.finish(job.id, 'failed', new AgentError('interrupted'), undefined, false)
    })()
    this.timer = setInterval(() => this.pump(), 1000)
    this.timer.unref()
  }

  get(id: number) {
    return agent(this.db, id, provider => this.connections.credentials.hasKey(provider))
  }

  save(input: AgentInput | Record<string, unknown>, id?: number) {
    const prior = id === undefined ? null : row(this.db, 'SELECT spec FROM agents WHERE id=?', id)
    const result = AgentCreate.safeParse({ ...parse(prior?.spec ?? null, {}), ...input })
    if (!result.success) invalid('에이전트 연결 설정을 확인해 주세요.')
    if (result.data.adapter === 'acp') throw new Fault(400, 'not_supported', 'ACP 연결은 M1에서 지원하지 않습니다.')
    const { secret, api_key_env, ...spec } = result.data
    if (spec.adapter === 'llm') throw new Fault(400, 'not_supported', 'Pi 연결을 선택해 주세요.')
    if (secret || api_key_env) invalid('공급자 연결에서 API 키를 설정해 주세요.')
    if (spec.adapter === 'pi' && !this.connections.models.getProvider(spec.config.provider)) invalid('등록된 공급자를 선택해 주세요.')
    const previous = parse<AgentInput | null>(prior?.spec ?? null, null)
    const wasLocal = previous?.adapter === 'pi' && this.connections.isLocal(previous.config.provider)
    if (spec.adapter === 'pi' && this.connections.isLocal(spec.config.provider) && !wasLocal &&
      spec.daily_token_budget === defaultBudget) spec.daily_token_budget = localBudget
    if (spec.adapter === 'pi' && !this.connections.isLocal(spec.config.provider) && wasLocal &&
      spec.daily_token_budget === localBudget) spec.daily_token_budget = defaultBudget
    if (get(this.db, 'SELECT id FROM agents WHERE handle=? AND id IS NOT ?', spec.handle, id ?? null)) {
      conflict('handle_taken', '이미 등록된 핸들입니다.')
    }
    return this.db.transaction(() => {
      const agentId = id ?? insert(this.db, 'INSERT INTO agents(handle,spec,created_at) VALUES(?,?,?)', spec.handle, json(spec), now())
      if (id !== undefined) run(this.db, 'UPDATE agents SET handle=?,spec=? WHERE id=?', spec.handle, json(spec), id)
      return this.get(agentId)
    })()
  }

  delete(id: number) {
    this.get(id)
    this.cancelWhere('agent_id=?', id)
    run(this.db, 'DELETE FROM agents WHERE id=?', id)
  }

  inspectAgents(configuredProviderIds?: Set<string>) {
    const items = all<{ id: number }>(this.db, 'SELECT id FROM agents ORDER BY id').map(r => this.get(r.id))
    let real = 0
    let mock = 0
    let activeConfiguredReal = 0
    const missingModelIds: number[] = []
    for (const item of items) {
      if (item.adapter === 'mock') {
        mock++
      } else if (item.adapter === 'pi') {
        real++
        const provider = this.connections.models.getProvider(item.config.provider)
        const isLocal = this.connections.isLocal(item.config.provider)
        const cachedLocalModels = isLocal ? this.connections.models.getModels(item.config.provider) : []
        const missing = !provider || (
          isLocal
            ? cachedLocalModels.length > 0 && !this.connections.models.getModel(item.config.provider, item.config.model)
            : !this.connections.models.getModel(item.config.provider, item.config.model)
        )
        if (missing) {
          missingModelIds.push(item.id)
        } else if (item.enabled && (!configuredProviderIds || configuredProviderIds.has(item.config.provider))) {
          activeConfiguredReal++
        }
      }
    }
    return { total: items.length, real, mock, active_configured_real: activeConfiguredReal, missing_model_ids: missingModelIds }
  }

  applyProviderToMockAgents(providerId: string, modelId: string) {
    const provider = this.connections.models.getProvider(providerId)
    if (!provider) invalid('등록된 공급자를 선택해 주세요.')
    if (!this.connections.isLocal(providerId) && !this.connections.models.getModel(providerId, modelId)) {
      invalid('해당 공급자에서 사용할 수 있는 모델을 선택해 주세요.')
    }
    // Only convert the built-in seeded default mock agents (@summarizer, @critic), never user-created practice mock agents.
    const defaultHandles = new Set(['summarizer', 'critic'])
    return this.db.transaction(() => {
      const items = all<{ id: number }>(this.db, 'SELECT id FROM agents ORDER BY id').map(r => this.get(r.id))
      const targets = items.filter(item => item.adapter === 'mock' && defaultHandles.has(item.handle))
      return targets.map(item => this.save({
        adapter: 'pi',
        config: {
          provider: providerId,
          model: modelId,
          max_output_tokens: item.max_output_tokens,
        },
      }, item.id))
    })()
  }

  async test(id: number) {
    const a = this.get(id)
    const started = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new AgentError('timeout')), Math.min(a.timeout_s, 30) * 1000)
    let sample = ''
    try {
      await streamAgent(a, this.connections, { system: '연결을 확인하는 짧은 문장을 답하세요.', request: '연결 확인', excerpt: '' }, controller.signal, {
        delta: text => { sample += text.slice(0, Math.max(0, 280 - sample.length)) }, status: () => {}, testing: true,
      })
      if (!sample.trim()) throw new AgentError('empty_response')
      return { ok: true, latency_ms: Date.now() - started, sample }
    } catch (error) {
      const problem = agentError(error, controller.signal)
      return { ok: false, error_code: problem.code, error: problem.message }
    } finally { clearTimeout(timer) }
  }

  private plan(a: Agent, target: Row, parent: Row, instruction: string): Plan {
    this.assertAiAllowed(target.paper_id)
    return reservePrompt(a, buildPrompt(this.db, a, target, parent, instruction))
  }

  private assertAiAllowed(paperId: number) {
    if (row(this.db, 'SELECT ai_policy FROM papers WHERE id=?', paperId).ai_policy === 'blocked')
      throw new Fault(403, 'ai_policy_blocked', '이 논문의 AI 사용이 차단되어 있습니다.')
  }

  private enqueue(plan: Plan, target: Row, triggerId: number, replyId: number) {
    const id = insert(this.db, `INSERT INTO agent_jobs(agent_id,paper_id,revision,trigger_post_id,target_post_id,reply_post_id,status,instruction,prompt,reserved,budget_day,created_at)
      VALUES(?,?,?,?,?,?,'queued',?,?,?,?,?)`, plan.agent.id, target.paper_id, target.revision, triggerId, target.id, replyId,
      plan.prompt.request, json({ input: plan.prompt, profile: plan.agent }), plan.reserved, todayDate(), now())
    run(this.db, "UPDATE posts SET status='pending',text='',meta=? WHERE id=?", json({ ...emptyPostMeta, job_id: id }), replyId)
    return id
  }

  private checkRequest(id: string, fingerprint: string) {
    const prior = get(this.db, 'SELECT * FROM requests WHERE id=?', id)
    if (prior && prior.fingerprint !== fingerprint) conflict('request_id_conflict', '이미 다른 요청에 사용한 request_id입니다.')
    return prior
  }

  reply(targetId: number, text: string, requestId: string) {
    requestId = requestId.toLowerCase()
    const fingerprint = digest(['reply', targetId, text])
    const result = this.db.transaction(() => {
      const prior = this.checkRequest(requestId, fingerprint)
      if (prior) return { replay: true, noteId: prior.reply_id as number, jobIds: parse<number[]>(prior.job_ids, []) }
      const parent = row(this.db, 'SELECT * FROM posts WHERE id=?', targetId)
      const target = row(this.db, 'SELECT s.*,p.revision,p.revealed_seq,p.status AS paper_status FROM posts s JOIN papers p ON p.id=s.paper_id WHERE s.id=?', parent.root_id ?? targetId)
      if (target.paper_status !== 'ready') conflict('paper_not_ready', '논문 분석이 완료되면 다시 시도해 주세요.')
      const handles = [...new Set([...text.matchAll(mentions)].map(match => match[1].toLowerCase()))]
      const agents = handles.flatMap(handle => {
        const item = get(this.db, 'SELECT id FROM agents WHERE handle=?', handle)
        const a = item ? this.get(item.id) : undefined
        return a?.enabled ? [a] : []
      })
      if (agents.length > 3) throw new Fault(400, 'too_many_mentions', '에이전트는 한 번에 세 명까지 멘션할 수 있습니다.')
      const activeHandles = new Set(agents.map(a => a.handle))
      // Keep the @handle in the question: stripping it turned "@summarizer 의 생각은?" into "의 생각은?" and the model
      // answered about the quoted author instead of giving its own view.
      const bare = text.replace(mentions, (match, handle: string) => activeHandles.has(handle.toLowerCase()) ? '' : match).trim()
      const instruction = bare ? text.trim() : '이 게시물을 설명해 주세요.'
      const plans = agents.map(a => this.plan(a, target, parent, instruction))
      reserve(this.db, plans)
      const time = now()
      const noteId = insert(this.db, `INSERT INTO posts(paper_id,parent_id,root_id,author_type,kind,status,text,created_at)
        VALUES(?,?,?,'user','note','done',?,?)`, parent.paper_id, targetId, target.id, text, time)
      const jobIds = plans.map(plan => {
        const replyId = insert(this.db, `INSERT INTO posts(paper_id,parent_id,root_id,agent_id,author_type,kind,status,text,created_at)
          VALUES(?,?,?,?,'agent','reply','pending','',?)`, parent.paper_id, noteId, target.id, plan.agent.id, time)
        return this.enqueue(plan, target, noteId, replyId)
      })
      run(this.db, 'INSERT INTO requests(id,fingerprint,anchor_post_id,reply_id,job_ids) VALUES(?,?,?,?,?)', requestId, fingerprint, targetId, noteId, json(jobIds))
      return { replay: false, noteId, jobIds }
    })()
    const note = post(this.db, result.noteId)
    const jobs = result.jobIds.flatMap(id => get(this.db, 'SELECT 1 FROM agent_jobs WHERE id=?', id) ? [this.job(id)] : [])
    const placeholders = jobs.map(job => post(this.db, job.reply_post_id))
    if (!result.replay) {
      this.emit('post.created', { post: note })
      for (const placeholder of placeholders) this.emit('post.created', { post: placeholder })
      for (const job of jobs) this.emit('job.updated', { job: jobSummary(this.db, job.id) })
      queueMicrotask(() => this.pump())
    }
    return { post: note, jobs, placeholders }
  }

  createThread(paperId: number, body: ThreadRequest) {
    const requestId = body.request_id.toLowerCase()
    const fingerprint = digest(['agent-thread', paperId, body.agent_id, body.kind, body.section_id ?? null])
    const result = this.db.transaction(() => {
      const prior = this.checkRequest(requestId, fingerprint)
      if (prior) {
        const jobId = parse<number[]>(prior.job_ids, [])[0]
        if (!get(this.db, 'SELECT 1 FROM agent_jobs WHERE id=?', jobId)) conflict('request_expired', '정리된 작업의 요청 기록입니다.')
        return { replay: true, jobId, placeholderId: prior.reply_id as number }
      }
      const p = row(this.db, 'SELECT status,revision FROM papers WHERE id=?', paperId)
      if (p.status !== 'ready') conflict('paper_not_ready', '논문 분석이 완료되면 다시 시도해 주세요.')
      if (body.kind === 'section_summary' && body.section_id === undefined) invalid('요약할 섹션을 선택해 주세요.')
      const a = this.get(body.agent_id)
      if (!a.enabled) conflict('agent_unavailable', '에이전트가 비활성화되어 있습니다.')
      this.assertAiAllowed(paperId)
      const plan = reservePrompt(a, buildThreadPrompt(this.db, paperId, body.kind, body.section_id))
      reserve(this.db, [plan])
      const target: Row = { ...row(this.db, 'SELECT * FROM posts WHERE paper_id=? AND seq=?', paperId, plan.prompt.thread!.sources[0].seq), revision: p.revision }
      const placeholderId = insert(this.db, `INSERT INTO posts(paper_id,parent_id,root_id,agent_id,author_type,kind,status,text,created_at)
        VALUES(?,?,?,?,'agent','agent_thread','pending','',?)`, paperId, target.id, target.id, a.id, now())
      run(this.db, 'INSERT INTO agent_threads(id,paper_id,kind,section_id) VALUES(?,?,?,?)', placeholderId, paperId, body.kind, body.section_id ?? null)
      const jobId = this.enqueue(plan, target, target.id, placeholderId)
      run(this.db, 'INSERT INTO requests(id,fingerprint,anchor_post_id,reply_id,job_ids) VALUES(?,?,?,?,?)',
        requestId, fingerprint, target.id, placeholderId, json([jobId]))
      return { replay: false, jobId, placeholderId }
    })()
    const placeholder = post(this.db, result.placeholderId)
    const job = this.job(result.jobId)
    if (!result.replay) {
      this.emit('post.created', { post: placeholder })
      this.emit('job.updated', { job: jobSummary(this.db, job.id) })
      queueMicrotask(() => this.pump())
    }
    return { job, placeholder }
  }

  timelineThreads(paperId: number) {
    return all(this.db, 'SELECT id,kind,anchor_seq FROM agent_threads WHERE paper_id=? AND anchor_seq IS NOT NULL ORDER BY id DESC', paperId)
      .map(({ id, kind, anchor_seq }) => ({ id, kind, anchor_seq,
        posts: posts(this.db, "s.kind='agent_thread' AND (s.id=? OR s.parent_id=?) AND s.status='done' ORDER BY s.id", id, id),
      }))
  }

  retry(id: number, requestId: string) {
    requestId = requestId.toLowerCase()
    const fingerprint = digest(['retry', id])
    const result = this.db.transaction(() => {
      const prior = this.checkRequest(requestId, fingerprint)
      if (prior) {
        const previousId = parse<number[]>(prior.job_ids, [])[0]
        if (!get(this.db, 'SELECT 1 FROM agent_jobs WHERE id=?', previousId)) {
          conflict('request_expired', '정리된 작업의 재시도 기록입니다.')
        }
        return { replay: true, id: previousId }
      }
      const old = this.job(id)
      this.assertAiAllowed(old.paper_id)
      const paper = row(this.db, 'SELECT revision,status FROM papers WHERE id=?', old.paper_id)
      if (paper.status !== 'ready') conflict('paper_not_ready', '논문 분석이 완료되면 다시 시도해 주세요.')
      if (paper.revision !== old.revision) conflict('stale_revision', '재분석 전 작업입니다. 새 질문을 작성해 주세요.')
      const placeholder = post(this.db, old.reply_post_id)
      if (!['failed', 'timeout', 'cancelled'].includes(old.status) || placeholder.meta.job_id !== id) conflict('retry_conflict', '이 작업은 재시도할 수 없습니다.')
      if (!old.agent_id) conflict('agent_unavailable', '에이전트가 삭제되었습니다.')
      const a = this.get(old.agent_id)
      if (!a.enabled) conflict('agent_unavailable', '에이전트가 비활성화되어 있습니다.')
      const target = row(this.db, 'SELECT * FROM posts WHERE id=?', old.target_post_id)
      const trigger = row(this.db, 'SELECT * FROM posts WHERE id=?', old.trigger_post_id)
      const thread = get(this.db, 'SELECT kind,section_id FROM agent_threads WHERE id=?', old.reply_post_id)
      const plan = thread ? reservePrompt(a, buildThreadPrompt(this.db, old.paper_id, thread.kind, thread.section_id ?? undefined))
        : this.plan(a, { ...target, revision: old.revision }, row(this.db, 'SELECT * FROM posts WHERE id=?', trigger.parent_id), old.instruction)
      reserve(this.db, [plan])
      const next = this.enqueue(plan, { ...target, revision: old.revision }, trigger.id, old.reply_post_id)
      run(this.db, 'INSERT INTO requests(id,fingerprint,anchor_post_id,job_ids) VALUES(?,?,?,?)', requestId, fingerprint, old.reply_post_id, json([next]))
      return { replay: false, id: next }
    })()
    const job = this.job(result.id)
    if (!result.replay) {
      this.emit('post.updated', { post: post(this.db, job.reply_post_id) })
      this.emit('job.updated', { job: jobSummary(this.db, job.id) })
      queueMicrotask(() => this.pump())
    }
    return job
  }

  job(id: number): Job {
    const job = jobSummary(this.db, id)
    const live = this.live.get(id)
    return { ...job, partial_text: job.status === 'running' ? live?.text ?? '' : null,
      last_seq_no: live?.seq ?? row(this.db, 'SELECT last_seq_no FROM agent_jobs WHERE id=?', id).last_seq_no }
  }

  cancel(id: number) {
    this.job(id)
    const error = new AgentError('cancelled')
    this.finish(id, 'cancelled', error)
    this.live.get(id)?.controller.abort(error)
    queueMicrotask(() => this.pump())
    return this.job(id)
  }

  cancelWhere(clause: string, ...values: number[]) {
    for (const r of all(this.db, 'SELECT id FROM agent_jobs WHERE ' + active + ' AND (' + clause + ')', ...values)) this.cancel(r.id)
  }

  pump() {
    if (this.stopped) return
    const expired = new Date(Date.now() - queueWaitMs).toISOString()
    for (const r of all(this.db, "SELECT id FROM agent_jobs WHERE status='queued' AND created_at<=?", expired)) {
      this.finish(r.id, 'timeout', new AgentError('queue_timeout'))
    }
    const used = new Set([...this.live.values()].map(job => job.agentId))
    for (const r of all(this.db, "SELECT * FROM agent_jobs WHERE status='queued' ORDER BY id")) {
      if (this.live.size >= 3) break
      if (!r.agent_id || !this.get(r.agent_id).enabled) {
        this.finish(r.id, 'failed', new AgentError('cancelled'))
        continue
      }
      if (used.has(r.agent_id)) continue
      used.add(r.agent_id)
      void this.execute(r)
    }
  }

  private async execute(r: Row) {
    const started = this.db.transaction(() => {
      if (!run(this.db, "UPDATE agent_jobs SET status='running',started_at=? WHERE id=? AND status='queued'", now(), r.id).changes) return false
      run(this.db, "UPDATE posts SET status='streaming' WHERE id=? AND json_extract(meta,'$.job_id')=?", r.reply_post_id, r.id)
      return true
    })()
    if (!started) return
    const { profile, input } = parse<{ profile: Agent; input: AgentPrompt }>(r.prompt, {} as never)
    const seen = new Map((input.thread?.sources ?? input.sources ?? []).map(source => [source.seq, source.page ?? null]))
    let toolReads = 0
    const job: Live = { agentId: r.agent_id, controller: new AbortController(), text: '', seq: 0, truncated: false }
    this.live.set(r.id, job)
    this.emit('job.updated', { job: jobSummary(this.db, r.id) })
    const identity = { job_id: r.id, post_id: r.reply_post_id, revision: r.revision }
    const timeout = setTimeout(() => {
      const error = new AgentError('timeout')
      if (!this.stopped) this.finish(r.id, 'timeout', error)
      job.controller.abort(error)
    }, Math.min(profile.timeout_s, 120) * 1000)
    const waiting = setTimeout(() => {
      if (!job.seq && !job.controller.signal.aborted) this.emit('job.status', { ...identity, text: '응답 대기 중' })
    }, 30_000)
    try {
      this.assertAiAllowed(r.paper_id)
      const status = (text: string) => {
        if (!job.controller.signal.aborted) this.emit('job.status', { ...identity, text })
      }
      const usage = await streamAgent(profile, this.connections, input, job.controller.signal, {
        beforeSend: () => this.assertAiAllowed(r.paper_id),
        onUsage: current => { job.usage = current },
        status, tools: paperTools(this.db, r.paper_id, status, (seq, page) => seen.set(seq, page), () => { toolReads++ }),
        delta: text => {
          if (job.controller.signal.aborted || !text || job.truncated) return
          const combined = job.text + text
          let end = combined.length
          const max = input.thread ? input.thread.keepMax * 10 + 1024 : limit
          if (combined.length > max) {
            const extra = Array.from(segmenter.segment(combined.slice(0, max * 8)))[max]
            if (extra || combined.length > max * 8) {
              end = Math.max(job.text.length, extra?.index ?? max * 8)
              job.truncated = true
            }
          }
          const addition = combined.slice(job.text.length, end)
          if (!addition) return
          job.text += addition
          job.seq++
          this.emit('job.delta', { ...identity, seq_no: job.seq, text: addition })
        },
      })
      if (this.stopped || job.controller.signal.aborted) return
      job.usage = usage
      if (!job.text.trim()) throw new AgentError('empty_response', undefined, usage)
      const thread = input.thread ? parseThread(job.text, input.thread.keepMax, seq => seen.has(seq), input.thread.sources[0]?.seq) : undefined
      const checks: EvidenceCheck[] = thread ? thread.map(({ quotes, issue }) => ({
        evidence_status: issue ?? 'valid',
        evidence: issue ? [] : quotes.map(seq => ({ seq, page: seen.get(seq) ?? null })),
      })) : [checkReplyEvidence(job.text, seen)]
      const coverage = input.thread?.scope && input.thread.total !== undefined ? {
        scope: input.thread.scope, total: input.thread.total, sampled: input.thread.sources.length, tool_reads: toolReads,
      } : undefined
      this.finish(r.id, 'done', undefined, usage, true, thread, checks, { agent_model: agentModelLabel(profile), coverage })
    } catch (error) {
      if (this.stopped) return
      const problem = agentError(error, job.controller.signal)
      this.finish(r.id, problem.code === 'timeout' ? 'timeout' : 'failed', problem, problem.usage ?? job.usage)
    } finally {
      clearTimeout(timeout)
      clearTimeout(waiting)
      this.live.delete(r.id)
      this.pump()
    }
  }

  private finish(id: number, status: 'done' | 'failed' | 'cancelled' | 'timeout', error?: AgentError,
    usage?: Usage, publish = true, thread?: ReturnType<typeof parseThread>, checks?: EvidenceCheck[],
    sourceMeta?: Pick<PostMeta, 'agent_model' | 'coverage'>) {
    const result = this.db.transaction(() => {
      const r = get(this.db, 'SELECT * FROM agent_jobs WHERE id=? AND ' + active, id)
      if (!r) return
      const live = this.live.get(id)
      const billed = usage ?? error?.usage ?? live?.usage
      const inputTokens = billed?.input ?? 0
      const outputTokens = billed?.output ?? 0
      const spentTokens = inputTokens + outputTokens
      run(this.db, `UPDATE agent_jobs SET status=?,error_code=?,error=?,finished_at=?,prompt='',last_seq_no=?,input_tokens=?,output_tokens=?,cost=? WHERE id=?`,
        status, error?.code ?? null, error?.message ?? null, now(), live?.seq ?? 0, inputTokens, outputTokens, billed?.cost ?? null, id)
      if (r.agent_id && spentTokens > 0) run(this.db, `INSERT INTO agent_usage(agent_id,day,tokens) VALUES(?,?,?)
        ON CONFLICT(agent_id,day) DO UPDATE SET tokens=tokens+excluded.tokens`,
        r.agent_id, r.budget_day, spentTokens)
      if (run(this.db, `UPDATE posts SET status=?,text=?,meta=? WHERE id=? AND json_extract(meta,'$.job_id')=?`,
        status === 'done' ? 'done' : 'failed', status === 'done' ? thread?.[0].text ?? live?.text.trim() ?? '' : '',
        json({ ...emptyPostMeta, ...sourceMeta, job_id: id, error_code: error?.code ?? null, truncated: Boolean(live?.truncated || usage?.truncated), ...checks?.[0], quotes: thread?.[0].quotes }), r.reply_post_id, id).changes) {
        const children = (thread ?? []).slice(1).map((item, index) => insert(this.db, `INSERT INTO posts
          (paper_id,parent_id,root_id,agent_id,author_type,kind,status,text,meta,created_at)
          VALUES(?,?,?,?,'agent','agent_thread','done',?,?,?)`, r.paper_id, r.reply_post_id, r.target_post_id, r.agent_id,
          item.text, json({ ...emptyPostMeta, job_id: id, agent_model: sourceMeta?.agent_model, ...checks?.[index + 1], quotes: item.quotes }), now()))
        if (thread) run(this.db, 'UPDATE agent_threads SET anchor_seq=? WHERE id=?', thread[0].quotes[0], r.reply_post_id)
        const notice = status === 'cancelled' ? null : notify(this.db, status === 'done' ? 'agent_reply' : 'agent_failed', r.paper_id,
          status === 'done' ? thread ? '에이전트 스레드가 도착했습니다.' : '에이전트 답글이 도착했습니다.'
            : error?.message ?? '에이전트 작업이 중단되었습니다.', r.reply_post_id, r.agent_id)
        return { post: post(this.db, r.reply_post_id), notice, children }
      }
    })()
    if (!result || !publish) return
    this.emit('post.updated', { post: result.post })
    for (const child of result.children) this.emit('post.created', { post: post(this.db, child) })
    this.emit('job.updated', { job: jobSummary(this.db, id) })
    if (result.notice) this.emit('notification.created', result.notice)
  }

  close() {
    this.stopped = true
    clearInterval(this.timer)
    for (const [id, job] of this.live) {
      const error = new AgentError('interrupted')
      this.finish(id, 'failed', error, undefined, false)
      job.controller.abort(error)
    }
  }
}

