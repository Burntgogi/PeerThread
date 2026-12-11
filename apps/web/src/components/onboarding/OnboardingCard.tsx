import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Circle,
  Loader2,
  Plug,
  Sparkles,
  X,
} from 'lucide-react'
import type { SystemStatus } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { useUiStore } from '../../lib/uiStore'
import { useI18n } from '../../lib/i18n'

export function MockToRealBridgeCard({
  status,
  compact = false,
}: {
  status: SystemStatus
  compact?: boolean
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const configured = status.configured_providers
  const [providerId, setProviderId] = useState(configured[0]?.id ?? '')
  const [modelId, setModelId] = useState('')

  useEffect(() => {
    if (configured.length > 0 && !configured.some(p => p.id === providerId)) {
      setProviderId(configured[0].id)
      setModelId('')
    }
  }, [configured, providerId])

  const {
    data: models,
    isLoading: loadingModels,
    isError: modelsError,
  } = useQuery({
    queryKey: queryKeys.providerModels(providerId),
    queryFn: async () =>
      (await api.request('providerModels', { params: { id: providerId } })).data.items,
    enabled: Boolean(providerId) && status.agents.mock > 0,
  })

  useEffect(() => {
    if (models && models.length > 0 && !models.some(m => m.id === modelId)) {
      setModelId(models[0].id)
    }
  }, [models, modelId])

  const applyMutation = useMutation({
    mutationFn: async () =>
      (
        await api.request('applyProviderToMock', {
          body: { provider: providerId, model: modelId },
        })
      ).data,
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast(
        t('onboarding.bridgeSuccess', {
          count: result.updated.length,
          provider: providerId,
          model: modelId,
        }),
        'success',
      )
    },
    onError: err => pushToast(formatApiError(err, t('onboarding.bridgeFailed')), 'error'),
  })

  if (configured.length === 0 || status.agents.mock === 0) return null

  return (
    <div
      className={`rounded-2xl border border-emerald-500/30 bg-emerald-500/5 ${
        compact ? 'p-3' : 'p-4'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <Bot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
            {t('onboarding.bridgeTitle', { count: status.agents.mock })}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-600 dark:text-zinc-400">
            {t('onboarding.bridgeDesc')}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <select
              aria-label={t('onboarding.bridgeProviderAria')}
              value={providerId}
              onChange={e => {
                setProviderId(e.target.value)
                setModelId('')
              }}
              className="rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium outline-none focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-950"
            >
              {configured.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t('onboarding.bridgeModelAria')}
              value={modelId}
              onChange={e => setModelId(e.target.value)}
              disabled={loadingModels || modelsError || !models?.length}
              className="min-w-[160px] max-w-[260px] rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-xs outline-none focus:border-emerald-500 disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-950"
            >
              {loadingModels ? (
                <option value="">{t('onboarding.bridgeLoading')}</option>
              ) : modelsError ? (
                <option value="">{t('onboarding.bridgeLoadError')}</option>
              ) : !models?.length ? (
                <option value="">{t('onboarding.bridgeNoModels')}</option>
              ) : (
                models.slice(0, 80).map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!providerId || !modelId || applyMutation.isPending}
              onClick={() => applyMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {applyMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {t('onboarding.bridgeApply')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function OnboardingCard({ firstPaperId }: { firstPaperId?: number }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)

  const { data: status } = useQuery({
    queryKey: queryKeys.status(),
    queryFn: async () => (await api.request('status')).data,
  })

  const sampleMutation = useMutation({
    mutationFn: async () => (await api.request('createSamplePaper')).data,
    onSuccess: result => {
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast(
        result.duplicate ? t('onboarding.sampleOpening') : t('onboarding.sampleCreated'),
        'success',
      )
      navigate(`/papers/${result.paper.id}`)
    },
    onError: err => pushToast(formatApiError(err, t('onboarding.sampleFailed')), 'error'),
  })

  const dismissMutation = useMutation({
    mutationFn: async () =>
      (await api.request('updateOnboarding', { body: { dismissed: true } })).data,
    onSuccess: updated => {
      queryClient.setQueryData<SystemStatus | undefined>(queryKeys.status(), prev =>
        prev ? { ...prev, onboarding: updated } : prev,
      )
    },
  })

  if (!status) return null
  const { steps, dismissed } = status.onboarding
  const completedCount = [
    steps.has_paper,
    steps.has_reading,
    steps.has_annotation,
    steps.has_real_ai,
  ].filter(Boolean).length

  if (dismissed) return null

  return (
    <section className="border-b border-zinc-200/80 p-4 dark:border-zinc-800/80">
      <div className="rounded-2xl border border-sky-500/25 bg-sky-50/60 p-4 dark:border-sky-500/20 dark:bg-sky-950/20">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                <Sparkles className="h-3 w-3" />
                {t('onboarding.badge', { done: completedCount, total: 4 })}
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {t('onboarding.localBadge', { version: status.pi_version })}
              </span>
            </div>
            <h2 className="mt-1.5 text-sm font-extrabold text-zinc-950 dark:text-zinc-50">
              {completedCount === 4 ? t('onboarding.doneTitle') : t('onboarding.title')}
            </h2>
          </div>
          <button
            type="button"
            aria-label={t('onboarding.closeAria')}
            onClick={() => dismissMutation.mutate()}
            className="rounded-full p-1 text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="mt-3 space-y-2 text-xs">
          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 dark:bg-zinc-950/70">
            <div className="flex items-center gap-2">
              {steps.has_paper ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-zinc-400" />
              )}
              <span className={steps.has_paper ? 'text-zinc-500 line-through' : 'font-semibold'}>
                {t('onboarding.step1')}
              </span>
            </div>
            {!steps.has_paper && (
              <button
                type="button"
                disabled={sampleMutation.isPending}
                onClick={() => sampleMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-3 py-1 text-[11px] font-bold text-white hover:bg-sky-600 disabled:opacity-60"
              >
                {sampleMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <BookOpen className="h-3 w-3" />
                )}
                {t('onboarding.step1Btn')}
              </button>
            )}
          </li>

          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 dark:bg-zinc-950/70">
            <div className="flex items-center gap-2">
              {steps.has_reading && steps.has_annotation ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-zinc-400" />
              )}
              <span
                className={
                  steps.has_reading && steps.has_annotation
                    ? 'text-zinc-500 line-through'
                    : 'font-semibold'
                }
              >
                {t('onboarding.step2')}
              </span>
            </div>
            {firstPaperId && !(steps.has_reading && steps.has_annotation) && (
              <Link
                to={`/papers/${firstPaperId}`}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400"
              >
                {t('onboarding.step2Link')}
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </li>

          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 dark:bg-zinc-950/70">
            <div className="flex items-center gap-2">
              {status.configured_providers.length > 0 ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-zinc-400" />
              )}
              <span
                className={
                  status.configured_providers.length > 0
                    ? 'text-zinc-500 line-through'
                    : 'font-semibold'
                }
              >
                {t('onboarding.step3')}
              </span>
            </div>
            {status.configured_providers.length === 0 && (
              <Link
                to="/connections"
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:border-sky-500 hover:text-sky-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
              >
                <Plug className="h-3 w-3" />
                {t('onboarding.step3Btn')}
              </Link>
            )}
          </li>

          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 dark:bg-zinc-950/70">
            <div className="flex items-center gap-2">
              {steps.has_real_ai ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-zinc-400" />
              )}
              <span className={steps.has_real_ai ? 'text-zinc-500 line-through' : 'font-semibold'}>
                {t('onboarding.step4')}
              </span>
            </div>
            {!steps.has_real_ai && (
              <Link
                to="/agents"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400"
              >
                {t('onboarding.step4Link')}
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </li>
        </ol>

        {status.configured_providers.length > 0 && status.agents.mock > 0 && (
          <div className="mt-3">
            <MockToRealBridgeCard status={status} compact />
          </div>
        )}

        <p className="mt-2.5 text-[11px] text-zinc-500">
          {t('onboarding.footer', { dir: status.data_dir })}
        </p>
      </div>
    </section>
  )
}
