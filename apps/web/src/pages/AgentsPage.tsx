import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AgentPatch, AgentProfile, Job, RouteInput } from '@xpaper/shared'
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  Loader2,
  Pencil,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import {
  api,
  formatApiError,
  type LocalProviderItem,
  type ProviderItem,
} from '../lib/api'
import {
  formatRelativeTime,
  formatUsdCost,
  jobStatusLabel,
  providerSourceLabel,
} from '../lib/format'
import { queryKeys } from '../lib/queryKeys'
import { useUiStore } from '../lib/uiStore'
import { useI18n } from '../lib/i18n'
import { ModelCatalogPicker } from '../components/common/ModelCatalogPicker'

type ThinkingLevel = 'off' | 'low' | 'medium' | 'high'

interface WizardFormState {
  handle: string
  display_name: string
  avatar: string
  bio: string
  system_prompt: string
  enabled: boolean
  timeout_s: number
  max_output_tokens: number
  daily_token_budget: number
  adapter: 'mock' | 'pi'
  // mock config
  delay_ms: number
  mock_text: string
  // pi config
  provider: string
  model: string
  thinking: ThinkingLevel
  tools: boolean
  max_turns: number
}

const emptyWizard: WizardFormState = {
  handle: '',
  display_name: '',
  avatar: '🤖',
  bio: '',
  system_prompt: '',
  enabled: true,
  timeout_s: 120,
  max_output_tokens: 1024,
  daily_token_budget: 200000,
  adapter: 'pi',
  delay_ms: 40,
  mock_text: '',
  provider: '',
  model: '',
  thinking: 'off',
  tools: true,
  max_turns: 6,
}

function agentToWizard(agent: AgentProfile): WizardFormState {
  return {
    ...emptyWizard,
    handle: agent.handle,
    display_name: agent.display_name,
    avatar: agent.avatar ?? '🤖',
    bio: agent.bio ?? '',
    system_prompt: agent.system_prompt,
    enabled: agent.enabled,
    timeout_s: agent.timeout_s,
    max_output_tokens:
      agent.adapter === 'pi' ? agent.config.max_output_tokens : agent.max_output_tokens,
    daily_token_budget: agent.daily_token_budget,
    adapter: agent.adapter,
    delay_ms: agent.adapter === 'mock' ? agent.config.delay_ms : 40,
    mock_text: agent.adapter === 'mock' ? (agent.config.text ?? '') : '',
    provider: agent.adapter === 'pi' ? agent.config.provider : '',
    model: agent.adapter === 'pi' ? agent.config.model : '',
    thinking: agent.adapter === 'pi' ? agent.config.thinking : 'off',
    tools: agent.adapter === 'pi' ? agent.config.tools : true,
    max_turns: agent.adapter === 'pi' ? agent.config.max_turns : 6,
  }
}

type TestResultState = {
  ok: boolean
  latency_ms?: number
  sample?: string
  error_code?: string
  error?: string
}

export function AgentsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<AgentProfile | null>(null)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [form, setForm] = useState<WizardFormState>(emptyWizard)
  const [modelRefreshCount, setModelRefreshCount] = useState(0)
  const [savedInWizard, setSavedInWizard] = useState<AgentProfile | null>(null)
  const [testResults, setTestResults] = useState<Record<number, TestResultState>>({})
  const [jobStatusFilter, setJobStatusFilter] = useState<string>('')

  const { data: agents = [], isLoading } = useQuery({
    queryKey: queryKeys.agents(),
    queryFn: async () => (await api.request('agents')).data.items,
  })

  const { data: presets } = useQuery({
    queryKey: queryKeys.presets(),
    queryFn: async () => (await api.request('presets')).data,
  })

  const { data: providers = [] } = useQuery({
    queryKey: queryKeys.providers(),
    queryFn: async () => (await api.request('providers')).data.items,
  })

  const { data: localProviders = [] } = useQuery({
    queryKey: queryKeys.localProviders(),
    queryFn: async () => (await api.request('localProviders')).data.items,
  })

  const { data: systemStatus } = useQuery({
    queryKey: queryKeys.status(),
    queryFn: async () => (await api.request('status')).data,
  })

  const missingModelIds = useMemo(
    () => new Set(systemStatus?.agents.missing_model_ids ?? []),
    [systemStatus],
  )

  const providersById = useMemo(
    () => new Map<string, ProviderItem>(providers.map(p => [p.id, p])),
    [providers],
  )
  const localById = useMemo(
    () => new Map<string, LocalProviderItem>(localProviders.map(lp => [lp.id, lp])),
    [localProviders],
  )

  const configuredProviders = useMemo(
    () =>
      providers
        .filter(p => p.configured)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [providers],
  )
  const unconfiguredProviders = useMemo(
    () =>
      providers
        .filter(p => !p.configured)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [providers],
  )

  const selectedProvider = providersById.get(form.provider)
  const selectedLocal = localById.get(form.provider)

  const { data: providerModels = [], isLoading: modelsLoading } = useQuery({
    queryKey: [...queryKeys.providerModels(form.provider), modelRefreshCount],
    queryFn: async () =>
      (
        await api.request('providerModels', {
          params: { id: form.provider },
          query: modelRefreshCount > 0 ? { refresh: '1' } : {},
        })
      ).data.items,
    enabled: Boolean(wizardOpen && form.adapter === 'pi' && form.provider),
  })

  const { data: jobsData } = useQuery({
    queryKey: queryKeys.jobs({ status: jobStatusFilter || undefined, limit: '30' }),
    queryFn: async () =>
      (
        await api.request('jobs', {
          query: {
            status: (jobStatusFilter || undefined) as Job['status'] | undefined,
            limit: '30',
          },
        })
      ).data,
  })

  const testAgent = useMutation({
    mutationFn: async (id: number) => ({
      id,
      res: (await api.request('testAgent', { params: { id: String(id) } })).data,
    }),
    onSuccess: ({ id, res }) => {
      setTestResults(prev => ({ ...prev, [id]: res }))
      pushToast(
        res.ok ? `연결 성공 (${res.latency_ms}ms)` : `연결 실패: ${res.error}`,
        res.ok ? 'success' : 'error',
      )
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const saveAgent = useMutation({
    mutationFn: async (opts: { runTest?: boolean }) => {
      const targetId = editingAgent?.id ?? savedInWizard?.id
      const maxOut = Math.max(16, Math.min(4096, Number(form.max_output_tokens) || 1024))
      const config =
        form.adapter === 'mock'
          ? {
              delay_ms: Number(form.delay_ms) || 40,
              text: form.mock_text.trim() ? form.mock_text.trim() : null,
            }
          : {
              provider: form.provider,
              model: form.model.trim(),
              thinking: form.thinking,
              tools: form.tools,
              max_turns: Math.max(1, Math.min(12, Number(form.max_turns) || 6)),
              max_output_tokens: maxOut,
            }

      let saved: AgentProfile
      if (targetId) {
        const patch: AgentPatch = {
          handle: form.handle.trim().toLowerCase(),
          display_name: form.display_name.trim(),
          avatar: form.avatar.trim() || null,
          bio: form.bio.trim() || null,
          system_prompt: form.system_prompt,
          enabled: form.enabled,
          timeout_s: Number(form.timeout_s) || 120,
          max_output_tokens: maxOut,
          daily_token_budget: Number(form.daily_token_budget) || 200000,
          adapter: form.adapter,
          config,
        }
        saved = (
          await api.request('patchAgent', {
            params: { id: String(targetId) },
            body: patch,
          })
        ).data
      } else {
        const baseCreate = {
          handle: form.handle.trim().toLowerCase(),
          display_name: form.display_name.trim(),
          avatar: form.avatar.trim() || null,
          bio: form.bio.trim() || null,
          system_prompt: form.system_prompt,
          enabled: form.enabled,
          timeout_s: Number(form.timeout_s) || 120,
          max_output_tokens: maxOut,
          daily_token_budget: Number(form.daily_token_budget) || 200000,
        }
        type CreateBody = RouteInput<'createAgent', 'body'>
        const createPayload: CreateBody =
          form.adapter === 'mock'
            ? {
                ...baseCreate,
                adapter: 'mock',
                config: config as Extract<CreateBody, { adapter: 'mock' }>['config'],
              }
            : {
                ...baseCreate,
                adapter: 'pi',
                config: config as Extract<CreateBody, { adapter: 'pi' }>['config'],
              }
        saved = (await api.request('createAgent', { body: createPayload })).data
      }

      return { saved, runTest: Boolean(opts.runTest) }
    },
    onSuccess: ({ saved, runTest }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      pushToast(`@${saved.handle} 에이전트를 저장했습니다.`, 'success')
      if (runTest) {
        setSavedInWizard(saved)
        setEditingAgent(saved)
        setStep(3)
        testAgent.mutate(saved.id)
      } else {
        setWizardOpen(false)
        setEditingAgent(null)
        setSavedInWizard(null)
      }
    },
    onError: err => pushToast(formatApiError(err, '에이전트를 저장하지 못했습니다.'), 'error'),
  })

  const deleteAgent = useMutation({
    mutationFn: async (id: number) => {
      await api.request('deleteAgent', { params: { id: String(id) } })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      pushToast('에이전트를 삭제했습니다. 기존 답글은 "삭제된 에이전트"로 유지됩니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const cancelJob = useMutation({
    mutationFn: async (jobId: number) =>
      (await api.request('cancelJob', { params: { id: String(jobId) } })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      pushToast('작업을 취소했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const retryJob = useMutation({
    mutationFn: async (jobId: number) =>
      (
        await api.request('retryJob', {
          params: { id: String(jobId) },
          body: { request_id: crypto.randomUUID() },
        })
      ).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      pushToast('작업을 다시 실행했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const openCreate = () => {
    const defaultProvider = configuredProviders[0]?.id ?? ''
    setEditingAgent(null)
    setSavedInWizard(null)
    setForm({
      ...emptyWizard,
      adapter: defaultProvider ? 'pi' : 'mock',
      provider: defaultProvider,
    })
    setStep(1)
    setWizardOpen(true)
  }

  const openEdit = (agent: AgentProfile) => {
    setEditingAgent(agent)
    setSavedInWizard(null)
    setForm(agentToWizard(agent))
    setStep(1)
    setWizardOpen(true)
  }

  const wizardTestResult = savedInWizard ? testResults[savedInWizard.id] : undefined

  return (
    <div>
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight">에이전트</h1>
          <p className="text-xs text-zinc-500">
            Pi 하네스 기반 논문 트친 · @멘션 및 스레드 생성
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Link
            to="/connections"
            className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            <Plug className="h-3.5 w-3.5 text-sky-500" />
            연결 관리
          </Link>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
          >
            <Plus className="h-3.5 w-3.5" />
            에이전트 추가
          </button>
        </div>
      </header>

      {/* Quick Connections status strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/70 px-4 py-2.5 text-xs dark:border-zinc-800/80 dark:bg-zinc-950/60">
        <span className="text-zinc-600 dark:text-zinc-400">
          연결된 모델 공급자{' '}
          <strong className="font-mono text-zinc-900 dark:text-zinc-100">
            {configuredProviders.length}개
          </strong>
          {configuredProviders.length === 0 && ' — 구독 로그인·API 키·로컬 AI를 연결하세요'}
        </span>
        <Link
          to="/connections"
          className="font-semibold text-sky-600 hover:underline dark:text-sky-400"
        >
          공급자 연결 설정 →
        </Link>
      </div>

      {/* Agent Cards */}
      <section className="divide-y divide-zinc-200/80 border-b border-zinc-200/80 dark:divide-zinc-800/80 dark:border-zinc-800/80">
        {isLoading ? (
          <div className="flex justify-center py-12 text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          agents.map(agent => {
            const testRes = testResults[agent.id]
            const prov = agent.adapter === 'pi' ? providersById.get(agent.config.provider) : undefined
            const localInfo = agent.adapter === 'pi' ? localById.get(agent.config.provider) : undefined

            return (
              <div key={agent.id} className="p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xl dark:bg-violet-950">
                    {agent.avatar || <Bot className="h-5 w-5 text-violet-500" />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold">{agent.display_name}</span>
                      <span className="font-mono text-xs text-zinc-500">@{agent.handle}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          agent.enabled
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800'
                        }`}
                      >
                        {agent.enabled ? t('common.active') : t('common.inactive')}
                      </span>
                      <span
                        className={`max-w-full break-all rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          agent.adapter === 'pi'
                            ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {agent.adapter === 'pi'
                          ? `${agent.config.provider} / ${agent.config.model}`
                          : t('common.mockBadge')}
                      </span>
                      {missingModelIds.has(agent.id) && (
                        <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                          {t('common.modelReselect')}
                        </span>
                      )}
                      {agent.adapter === 'pi' && agent.config.thinking !== 'off' && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <Brain className="h-2.5 w-2.5" />
                          thinking:{agent.config.thinking}
                        </span>
                      )}
                      {agent.adapter === 'pi' && agent.config.tools && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          <Wrench className="h-2.5 w-2.5" />
                          도구 ON
                        </span>
                      )}
                    </div>

                    {agent.bio && (
                      <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{agent.bio}</p>
                    )}

                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-zinc-500">
                      {agent.adapter === 'pi' && (
                        <>
                          <span>
                            연결:{' '}
                            {localInfo
                              ? localInfo.base_url
                              : prov
                                ? `${prov.name} (${providerSourceLabel(prov.source)})`
                                : agent.config.provider}
                          </span>
                          <span>
                            최대 {agent.config.max_turns}턴 · {agent.config.max_output_tokens} tok
                          </span>
                        </>
                      )}
                      <span>
                        오늘 토큰 {agent.tokens_used_today.toLocaleString()} /{' '}
                        {agent.daily_token_budget.toLocaleString()}
                      </span>
                    </div>

                    {agent.adapter === 'pi' && prov && !prov.configured && (
                      <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
                        공급자({prov.name}) 자격 증명이 없습니다.{' '}
                        <Link to="/connections" className="font-semibold underline">
                          연결 화면에서 설정
                        </Link>
                      </p>
                    )}

                    {testRes && (
                      <div
                        className={`mt-2 rounded-xl border p-2.5 text-xs ${
                          testRes.ok
                            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                            : 'border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200'
                        }`}
                      >
                        {testRes.ok ? (
                          <p>
                            <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
                            연결 확인 ({testRes.latency_ms}ms): {testRes.sample}
                          </p>
                        ) : (
                          <p>
                            <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                            [{testRes.error_code}] {testRes.error}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={testAgent.isPending}
                        onClick={() => testAgent.mutate(agent.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                      >
                        <PlugZap className="h-3.5 w-3.5 text-sky-500" />
                        연결 테스트
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(agent)}
                        className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        수정
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            window.confirm(
                              `@${agent.handle} 에이전트를 삭제할까요? 기존 답글은 "삭제된 에이전트"로 남습니다.`,
                            )
                          ) {
                            deleteAgent.mutate(agent.id)
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 px-3 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:border-rose-900/60 dark:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        삭제
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </section>

      {/* Job History */}
      <section className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold">최근 에이전트 작업</h2>
          <select
            value={jobStatusFilter}
            onChange={e => setJobStatusFilter(e.target.value)}
            aria-label="작업 상태 필터"
            className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs dark:border-zinc-800 dark:bg-zinc-900"
          >
            <option value="">전체 상태</option>
            <option value="running">작성 중</option>
            <option value="queued">대기 중</option>
            <option value="done">완료</option>
            <option value="failed">실패</option>
            <option value="cancelled">취소됨</option>
            <option value="timeout">시간 초과</option>
          </select>
        </div>

        {!jobsData?.items.length ? (
          <p className="py-6 text-center text-xs text-zinc-500">아직 실행된 작업이 없습니다.</p>
        ) : (
          <div className="space-y-2">
            {jobsData.items.map(job => {
              const isActive = job.status === 'queued' || job.status === 'running'
              const canRetry =
                job.status === 'failed' || job.status === 'cancelled' || job.status === 'timeout'
              return (
                <div
                  key={job.id}
                  className="rounded-2xl border border-zinc-200 p-3 text-xs dark:border-zinc-800"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold">#{job.id}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          job.status === 'done'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : isActive
                              ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {jobStatusLabel(job.status)}
                      </span>
                      <span className="text-zinc-400">{formatRelativeTime(job.created_at)}</span>
                    </div>
                    <Link
                      to={`/papers/${job.paper_id}`}
                      className="font-semibold text-sky-600 hover:underline dark:text-sky-400"
                    >
                      논문 보기
                    </Link>
                  </div>
                  <p className="mt-1 line-clamp-2 text-zinc-700 dark:text-zinc-300">
                    {job.instruction}
                  </p>
                  {job.error && (
                    <p className="mt-1 text-rose-600 dark:text-rose-400">
                      [{job.error_code}] {job.error}
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                    <span className="font-mono">
                      토큰: in {job.input_tokens ?? '-'} / out {job.output_tokens ?? '-'}
                      {job.cost !== undefined && job.cost !== null
                        ? ` · 비용 ${formatUsdCost(job.cost)}`
                        : ''}
                    </span>
                    <div className="flex gap-1.5">
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => cancelJob.mutate(job.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-0.5 font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          취소
                        </button>
                      )}
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => retryJob.mutate(job.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 font-semibold text-sky-600 dark:text-sky-400"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                          재시도
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Create / Edit Wizard Modal */}
      {wizardOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setWizardOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
            onClick={e => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold">
                  {editingAgent ? `@${editingAgent.handle} 수정` : '새 에이전트 등록'}
                </h2>
                <p className="text-xs text-zinc-500">
                  {step === 1
                    ? '1단계: 역할 프리셋과 프로필'
                    : step === 2
                      ? '2단계: 공급자·모델 및 실행 옵션'
                      : '3단계: 연결 테스트'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {step === 1 ? (
              <div className="space-y-3">
                {presets?.roles && !editingAgent && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-zinc-500">
                      역할 프리셋
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {presets.roles.map(role => (
                        <button
                          key={role.handle}
                          type="button"
                          onClick={() =>
                            setForm(f => ({
                              ...f,
                              handle: role.handle,
                              display_name: role.display_name,
                              avatar: role.avatar ?? '🤖',
                              bio: role.bio ?? '',
                              system_prompt: role.system_prompt,
                              max_output_tokens: role.recommended_max_output_tokens ?? f.max_output_tokens,
                            }))
                          }
                          className="rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium hover:border-sky-500 hover:text-sky-600 dark:border-zinc-800"
                        >
                          {role.avatar} {role.display_name} (@{role.handle})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">
                      핸들 (영문/숫자/_ 2~20자)
                    </label>
                    <input
                      type="text"
                      value={form.handle}
                      onChange={e => setForm(f => ({ ...f, handle: e.target.value }))}
                      placeholder="summarizer"
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">표시 이름</label>
                    <input
                      type="text"
                      value={form.display_name}
                      onChange={e => setForm(f => ({ ...f, display_name: e.target.value }))}
                      placeholder="요약가"
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">아바타</label>
                    <input
                      type="text"
                      value={form.avatar}
                      onChange={e => setForm(f => ({ ...f, avatar: e.target.value }))}
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">소개</label>
                    <input
                      type="text"
                      value={form.bio}
                      onChange={e => setForm(f => ({ ...f, bio: e.target.value }))}
                      placeholder="핵심 주장과 수식을 쉽게 풀어줍니다"
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-500">
                    시스템 프롬프트
                  </label>
                  <textarea
                    rows={4}
                    value={form.system_prompt}
                    onChange={e => setForm(f => ({ ...f, system_prompt: e.target.value }))}
                    className="w-full rounded-xl border border-zinc-200 bg-transparent p-2.5 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">
                      일일 토큰 한도
                    </label>
                    <input
                      type="number"
                      min={1000}
                      step={10000}
                      value={form.daily_token_budget}
                      onChange={e =>
                        setForm(f => ({ ...f, daily_token_budget: Number(e.target.value) }))
                      }
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-500">
                      타임아웃 (초, 1~120)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={form.timeout_s}
                      onChange={e => setForm(f => ({ ...f, timeout_s: Number(e.target.value) }))}
                      className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={form.enabled}
                    onChange={e => setForm(f => ({ ...f, enabled: e.target.checked }))}
                    className="accent-sky-500"
                  />
                  활성화 (스레드 @멘션 및 스레드 요청 목록에 표시)
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setWizardOpen(false)}
                    className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={!form.handle.trim() || !form.display_name.trim()}
                    onClick={() => setStep(2)}
                    className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
                  >
                    다음: 공급자·모델
                  </button>
                </div>
              </div>
            ) : step === 2 ? (
              <div className="space-y-3.5">
                {/* Adapter selector: Pi vs Mock + disabled ACP */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setForm(f => ({
                        ...f,
                        adapter: 'pi',
                        provider: f.provider || configuredProviders[0]?.id || '',
                      }))
                    }
                    className={`flex-1 rounded-xl border py-2 text-xs font-bold ${
                      form.adapter === 'pi'
                        ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    Pi (구독 · API 키 · 로컬 AI)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, adapter: 'mock' }))}
                    className={`flex-1 rounded-xl border py-2 text-xs font-bold ${
                      form.adapter === 'mock'
                        ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    Mock (테스트 · 데모)
                  </button>
                  <button
                    type="button"
                    disabled
                    className="cursor-not-allowed rounded-xl border border-zinc-200 bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    ACP (M2)
                  </button>
                </div>

                {form.adapter === 'mock' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-500">
                        토큰 지연 (ms, 0~1000)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={form.delay_ms}
                        onChange={e => setForm(f => ({ ...f, delay_ms: Number(e.target.value) }))}
                        className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm dark:border-zinc-800"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-500">
                        고정 응답 텍스트 (비워두면 자동 모의 응답)
                      </label>
                      <textarea
                        rows={2}
                        value={form.mock_text}
                        onChange={e => setForm(f => ({ ...f, mock_text: e.target.value }))}
                        className="w-full rounded-xl border border-zinc-200 bg-transparent p-2.5 text-sm dark:border-zinc-800"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {/* Provider Picker (configured selectable; unconfigured link to /connections) */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs font-semibold text-zinc-500">
                          공급자 선택 (연결된 공급자만 선택 가능)
                        </label>
                        <Link
                          to="/connections"
                          onClick={() => setWizardOpen(false)}
                          className="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                        >
                          + 새 공급자 연결
                        </Link>
                      </div>

                      {configuredProviders.length === 0 ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                          <p className="font-semibold">연결된 공급자가 아직 없습니다.</p>
                          <p className="mt-0.5">
                            먼저 연결 화면에서 구독 로그인, API 키 또는 로컬 AI를 등록해 주세요.
                          </p>
                          <Link
                            to="/connections"
                            onClick={() => setWizardOpen(false)}
                            className="mt-2 inline-flex items-center gap-1 rounded-full bg-sky-500 px-3 py-1 font-bold text-white"
                          >
                            <Plug className="h-3 w-3" />
                            연결 화면으로 이동
                          </Link>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto pr-1">
                          {configuredProviders.map(p => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setForm(f => ({ ...f, provider: p.id, model: '' }))
                              }}
                              className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                                form.provider === p.id
                                  ? 'border-sky-500 bg-sky-500/10'
                                  : 'border-zinc-200 hover:border-zinc-400 dark:border-zinc-800'
                              }`}
                            >
                              <span className="truncate font-bold">{p.name}</span>
                              <span className="font-mono text-[10px] text-zinc-500">
                                {p.kind === 'local' ? '로컬 AI' : providerSourceLabel(p.source)} ·{' '}
                                {p.model_count}개
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {unconfiguredProviders.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-zinc-400">
                          <span>미연결:</span>
                          {unconfiguredProviders.slice(0, 5).map(p => (
                            <Link
                              key={p.id}
                              to="/connections"
                              onClick={() => setWizardOpen(false)}
                              className="rounded-full border border-zinc-200/80 px-2 py-0.5 text-[10px] text-zinc-500 hover:border-sky-400 hover:text-sky-600 dark:border-zinc-800"
                            >
                              {p.name} (연결하기)
                            </Link>
                          ))}
                          {unconfiguredProviders.length > 5 && (
                            <Link
                              to="/connections"
                              onClick={() => setWizardOpen(false)}
                              className="text-[10px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                            >
                              외 {unconfiguredProviders.length - 5}개…
                            </Link>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Model Picker */}
                    {form.provider && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-zinc-500">
                            모델 선택 ({providerModels.length}개)
                          </label>
                          <button
                            type="button"
                            onClick={() => setModelRefreshCount(c => c + 1)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                          >
                            <RefreshCw className="h-3 w-3" />
                            목록 새로고침
                          </button>
                        </div>

                        {modelsLoading ? (
                          <div className="flex items-center justify-center gap-2 py-4 text-xs text-zinc-400">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            모델 불러오는 중…
                          </div>
                        ) : providerModels.length > 0 ? (
                          <ModelCatalogPicker
                            models={providerModels}
                            mode="select"
                            selectedModelId={form.model}
                            isOauthOrFree={selectedProvider?.source === 'oauth'}
                            maxHeightClass="max-h-56"
                            onSelect={modelId => setForm(f => ({ ...f, model: modelId }))}
                          />
                        ) : (
                          <p className="rounded-xl border border-zinc-200 p-3 text-xs text-zinc-500 dark:border-zinc-800">
                            표시할 모델이 없습니다. 아래에 모델 ID를 직접 입력하거나 새로고침하세요.
                          </p>
                        )}

                        <input
                          type="text"
                          value={form.model}
                          onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
                          placeholder="선택된 모델 ID (직접 입력 가능)"
                          className="mt-2 w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-1.5 font-mono text-xs outline-none focus:border-sky-500 dark:border-zinc-800"
                        />
                      </div>
                    )}

                    {/* Pi Agent Execution Controls */}
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">
                          Thinking
                        </label>
                        <select
                          value={form.thinking}
                          onChange={e =>
                            setForm(f => ({ ...f, thinking: e.target.value as ThinkingLevel }))
                          }
                          className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <option value="off">off (끄기)</option>
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">
                          최대 턴 (1~12)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          value={form.max_turns}
                          onChange={e => setForm(f => ({ ...f, max_turns: Number(e.target.value) }))}
                          className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-xs dark:border-zinc-800"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-500">
                          최대 출력 토큰
                        </label>
                        <input
                          type="number"
                          min={16}
                          max={4096}
                          value={form.max_output_tokens}
                          onChange={e =>
                            setForm(f => ({ ...f, max_output_tokens: Number(e.target.value) }))
                          }
                          className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-xs dark:border-zinc-800"
                        />
                      </div>
                    </div>

                    <label className="flex items-start gap-2 rounded-xl border border-zinc-200 p-2.5 text-xs dark:border-zinc-800">
                      <input
                        type="checkbox"
                        checked={form.tools}
                        onChange={e => setForm(f => ({ ...f, tools: e.target.checked }))}
                        className="mt-0.5 accent-sky-500"
                      />
                      <span>
                        <strong>읽기 전용 논문 도구 허용</strong>
                        <span className="block text-[11px] text-zinc-500">
                          get_posts, search_paper, get_reference, get_media (아직 열지 않은 본문도
                          조회할 수 있음 · 파일/셸/네트워크 도구 없음)
                        </span>
                      </span>
                    </label>

                    {/* Data transmission notice */}
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
                      <p className="font-semibold">전송 범위 및 연결 주소 안내</p>
                      <p className="mt-0.5 leading-relaxed">
                        호출 시 질문, 인용한 원문, 이전 대화 일부와 활성화된 읽기 전용 도구 결과가{' '}
                        <span className="font-mono font-semibold">
                          {selectedLocal?.base_url ??
                            selectedProvider?.name ??
                            (form.provider || '선택한 공급자')}
                        </span>
                        (으)로 전송됩니다.
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
                  >
                    이전
                  </button>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        saveAgent.isPending ||
                        (form.adapter === 'pi' && (!form.provider || !form.model.trim()))
                      }
                      onClick={() => saveAgent.mutate({ runTest: false })}
                      className="rounded-full border border-zinc-300 px-4 py-1.5 text-xs font-bold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
                    >
                      저장만 하기
                    </button>
                    <button
                      type="button"
                      disabled={
                        saveAgent.isPending ||
                        (form.adapter === 'pi' && (!form.provider || !form.model.trim()))
                      }
                      onClick={() => saveAgent.mutate({ runTest: true })}
                      className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
                    >
                      {saveAgent.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5" />
                      )}
                      저장 후 연결 테스트
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* Step 3: Live Connection Test */
              <div className="space-y-4">
                <div className="rounded-2xl border border-zinc-200 p-4 text-xs dark:border-zinc-800">
                  <p className="font-bold text-zinc-900 dark:text-zinc-100">
                    @{savedInWizard?.handle} 연결 확인
                  </p>
                  <p className="mt-0.5 font-mono text-zinc-500">
                    {savedInWizard?.adapter === 'pi'
                      ? `${savedInWizard.config.provider} / ${savedInWizard.config.model}`
                      : 'mock'}
                  </p>

                  <div className="mt-3">
                    {testAgent.isPending ? (
                      <div className="flex items-center gap-2 text-sky-600 dark:text-sky-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Pi 에이전트로 짧은 테스트 호출을 실행하는 중…
                      </div>
                    ) : wizardTestResult?.ok ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                        <p className="flex items-center gap-1.5 font-bold">
                          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                          연결 성공 ({wizardTestResult.latency_ms}ms)
                        </p>
                        <p className="mt-1">{wizardTestResult.sample}</p>
                      </div>
                    ) : wizardTestResult ? (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
                        <p className="flex items-center gap-1.5 font-bold">
                          <AlertTriangle className="h-4 w-4 text-rose-500" />
                          연결 실패 [{wizardTestResult.error_code}]
                        </p>
                        <p className="mt-1">{wizardTestResult.error}</p>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
                  >
                    설정으로 돌아가기
                  </button>
                  <div className="flex gap-2">
                    {savedInWizard && (
                      <button
                        type="button"
                        disabled={testAgent.isPending}
                        onClick={() => testAgent.mutate(savedInWizard.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        다시 테스트
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setWizardOpen(false)
                        setEditingAgent(null)
                        setSavedInWizard(null)
                      }}
                      className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
                    >
                      완료
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
