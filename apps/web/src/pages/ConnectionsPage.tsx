import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import {
  api,
  formatApiError,
  type LocalProviderCreateInput,
  type LocalProviderItem,
  type LocalProviderPatchInput,
  type ProviderItem,
  type ProviderModelItem,
} from '../lib/api'
import {
  providerSourceLabel,
} from '../lib/format'
import { useLoginStore, type LoginSession } from '../lib/loginStore'
import { queryKeys } from '../lib/queryKeys'
import { useUiStore } from '../lib/uiStore'
import { ModelCatalogPicker } from '../components/common/ModelCatalogPicker'
import { MockToRealBridgeCard } from '../components/onboarding/OnboardingCard'
import { useI18n } from '../lib/i18n'

const LOCAL_URL_EXAMPLES = [
  { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { label: 'llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  { label: 'vLLM', url: 'http://127.0.0.1:8000/v1' },
] as const

type LocalApiType = LocalProviderItem['api']

function ProviderModelsPreview({
  providerId,
  refreshToken,
}: {
  providerId: string
  refreshToken: number
}) {
  const pushToast = useUiStore(s => s.pushToast)
  const { data, isLoading, isError, error } = useQuery({
    queryKey: [...queryKeys.providerModels(providerId), refreshToken],
    queryFn: async () =>
      (
        await api.request('providerModels', {
          params: { id: providerId },
          query: refreshToken > 0 ? { refresh: '1' } : {},
        })
      ).data.items,
  })

  if (isLoading) {
    return (
      <div className="mt-2.5 flex items-center gap-1.5 text-xs text-zinc-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        모델 목록 불러오는 중…
      </div>
    )
  }

  if (isError) {
    return (
      <p className="mt-2.5 text-xs text-rose-600 dark:text-rose-400">
        {formatApiError(error, '모델 목록을 가져오지 못했습니다.')}
      </p>
    )
  }

  const models: ProviderModelItem[] = data ?? []
  if (models.length === 0) {
    return <p className="mt-2.5 text-xs text-zinc-500">조회된 모델이 없습니다.</p>
  }

  return (
    <div className="mt-3">
      <ModelCatalogPicker
        models={models}
        mode="browse"
        maxHeightClass="max-h-72"
        onCopyId={id => pushToast(`모델 ID 복사됨: ${id}`, 'info')}
      />
    </div>
  )
}

function OAuthSessionBox({
  session,
  onSubmitInput,
  onCancel,
  onDismiss,
  submitting,
  cancelling,
}: {
  session: LoginSession
  onSubmitInput: (loginId: string, value: string) => void
  onCancel: (loginId: string) => void
  onDismiss: () => void
  submitting: boolean
  cancelling: boolean
}) {
  const pushToast = useUiStore(s => s.pushToast)
  const [inputVal, setInputVal] = useState('')
  const [copied, setCopied] = useState(false)

  const isTerminal = session.state === 'done' || session.state === 'error'
  const linkUrl = session.url ?? session.lastUrl

  const copyText = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val)
      setCopied(true)
      pushToast('클립보드에 복사했습니다.', 'info')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      pushToast('복사에 실패했습니다.', 'error')
    }
  }

  return (
    <div
      className={`mt-3 rounded-2xl border p-3.5 text-xs ${
        session.state === 'done'
          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
          : session.state === 'error'
            ? 'border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200'
            : 'border-sky-200 bg-sky-50/60 text-zinc-900 dark:border-sky-900/50 dark:bg-sky-950/20 dark:text-zinc-100'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-bold">
          {session.state === 'done' ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <span>연결 완료</span>
            </>
          ) : session.state === 'error' ? (
            <>
              <AlertTriangle className="h-4 w-4 text-rose-500" />
              <span>로그인 중단 / 오류</span>
            </>
          ) : (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
              <span>
                {session.state === 'open_url'
                  ? '브라우저에서 로그인해 주세요'
                  : session.state === 'device_code'
                    ? '디바이스 코드를 입력해 주세요'
                    : session.state === 'prompt'
                      ? '추가 입력이 필요합니다'
                      : '인증 완료 대기 중…'}
              </span>
            </>
          )}
        </div>

        {isTerminal ? (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-full p-1 text-zinc-500 hover:bg-black/10 dark:hover:bg-white/10"
            aria-label="닫기"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => onCancel(session.loginId)}
            className="rounded-full border border-zinc-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
          >
            취소
          </button>
        )}
      </div>

      {session.message && <p className="mt-1.5 leading-relaxed">{session.message}</p>}

      {/* device_code big copyable code */}
      {session.state === 'device_code' && session.userCode && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-sky-300/70 bg-white px-3.5 py-2.5 dark:border-sky-800 dark:bg-zinc-950">
          <span className="font-mono text-lg font-extrabold tracking-widest text-zinc-950 dark:text-white">
            {session.userCode}
          </span>
          <button
            type="button"
            onClick={() => void copyText(session.userCode!)}
            className="inline-flex items-center gap-1 rounded-full bg-sky-500 px-3 py-1 text-[11px] font-bold text-white hover:bg-sky-600"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? '복사됨' : '코드 복사'}
          </button>
        </div>
      )}

      {/* open_url / device_code / waiting URL box */}
      {!isTerminal && linkUrl && (
        <div className="mt-2.5 space-y-2">
          <div className="break-all rounded-xl border border-zinc-200 bg-white px-2.5 py-2 font-mono text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            {linkUrl}
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={linkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              브라우저에서 열기
            </a>
            <button
              type="button"
              onClick={() => void copyText(linkUrl)}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            >
              <Copy className="h-3 w-3" />
              URL 복사
            </button>
          </div>
        </div>
      )}

      {/* prompt state: select options OR text/secret/manual_code input */}
      {session.state === 'prompt' && (
        <div className="mt-3 space-y-2">
          {session.promptType === 'select' && session.options && session.options.length > 0 ? (
            <div className="space-y-1.5">
              {session.options.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => onSubmitInput(session.loginId, opt.id)}
                  className="block w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-left transition-colors hover:border-sky-500 hover:bg-sky-50/50 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:bg-sky-950/30"
                >
                  <p className="font-bold text-zinc-900 dark:text-zinc-100">{opt.label}</p>
                  {opt.description && (
                    <p className="mt-0.5 text-[11px] text-zinc-500">{opt.description}</p>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={e => {
                e.preventDefault()
                const trimmed = inputVal.trim()
                if (!trimmed) return
                onSubmitInput(session.loginId, trimmed)
                setInputVal('')
              }}
            >
              <input
                type={session.promptType === 'secret' ? 'password' : 'text'}
                value={inputVal}
                onChange={e => setInputVal(e.target.value)}
                placeholder={
                  session.promptType === 'manual_code'
                    ? '인증 코드 또는 리디렉션 URL 붙여넣기'
                    : '값 입력…'
                }
                className="flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-950"
              />
              <button
                type="submit"
                disabled={!inputVal.trim() || submitting}
                className="rounded-full bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
              >
                전송
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  )
}

export function ConnectionsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)

  const loginSessions = useLoginStore(s => s.sessions)
  const activeByProvider = useLoginStore(s => s.activeByProvider)
  const registerLogin = useLoginStore(s => s.registerLogin)
  const dismissProvider = useLoginStore(s => s.dismissProvider)

  const [apiSearch, setApiSearch] = useState('')
  const [configuredOnly, setConfiguredOnly] = useState(false)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [expandedModels, setExpandedModels] = useState<Record<string, number>>({})

  // Local provider form modal
  const [localModal, setLocalModal] = useState<
    | { mode: 'create' }
    | { mode: 'edit'; item: LocalProviderItem }
    | null
  >(null)
  const [localName, setLocalName] = useState('')
  const [localBaseUrl, setLocalBaseUrl] = useState('')
  const [localApi, setLocalApi] = useState<LocalApiType>('openai-completions')
  const [localKeyAction, setLocalKeyAction] = useState<'keep' | 'set' | 'clear'>('keep')
  const [localKeyVal, setLocalKeyVal] = useState('')

  const { data: providers = [], isLoading: providersLoading } = useQuery({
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

  const providersById = useMemo(
    () => new Map<string, ProviderItem>(providers.map(p => [p.id, p])),
    [providers],
  )

  const oauthProviders = useMemo(
    () =>
      providers
        .filter(p => p.kind === 'builtin' && p.auth.oauth)
        .sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name)),
    [providers],
  )

  const apiKeyProviders = useMemo(() => {
    const q = apiSearch.trim().toLowerCase()
    return providers
      .filter(p => p.kind === 'builtin' && p.auth.api_key)
      .filter(p => (!configuredOnly || p.configured))
      .filter(p => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))
      .sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name))
  }, [providers, apiSearch, configuredOnly])

  const startLogin = useMutation({
    mutationFn: async (providerId: string) => {
      const { data } = await api.request('startProviderLogin', { params: { id: providerId } })
      return { providerId, loginId: data.login_id }
    },
    onSuccess: ({ providerId, loginId }) => {
      registerLogin(providerId, loginId)
    },
    onError: err => pushToast(formatApiError(err, '로그인을 시작하지 못했습니다.'), 'error'),
  })

  const submitLoginInput = useMutation({
    mutationFn: async ({ loginId, value }: { loginId: string; value: string }) => {
      await api.request('inputProviderLogin', {
        params: { login_id: loginId },
        body: { value },
      })
    },
    onError: err => pushToast(formatApiError(err, '입력값을 전송하지 못했습니다.'), 'error'),
  })

  const cancelLogin = useMutation({
    mutationFn: async (loginId: string) => {
      await api.request('cancelProviderLogin', { params: { login_id: loginId } })
    },
    onError: err => pushToast(formatApiError(err, '로그인 취소에 실패했습니다.'), 'error'),
  })

  const saveApiKey = useMutation({
    mutationFn: async ({ providerId, key }: { providerId: string; key: string }) =>
      (await api.request('putProviderKey', { params: { id: providerId }, body: { key } })).data,
    onSuccess: updated => {
      setEditingKeyId(null)
      setKeyInput('')
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.providerModels(updated.id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast(`${updated.name} API 키를 저장했습니다.`, 'success')
    },
    onError: err => pushToast(formatApiError(err, 'API 키를 저장하지 못했습니다.'), 'error'),
  })

  const deleteCredential = useMutation({
    mutationFn: async (providerId: string) => {
      await api.request('deleteProviderCredential', { params: { id: providerId } })
      return providerId
    },
    onSuccess: providerId => {
      dismissProvider(providerId)
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.providerModels(providerId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast('저장된 자격 증명을 삭제했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err, '자격 증명을 삭제하지 못했습니다.'), 'error'),
  })

  const openCreateLocal = () => {
    setLocalModal({ mode: 'create' })
    setLocalName('')
    setLocalBaseUrl('')
    setLocalApi('openai-completions')
    setLocalKeyAction('set')
    setLocalKeyVal('')
  }

  const openEditLocal = (item: LocalProviderItem) => {
    setLocalModal({ mode: 'edit', item })
    setLocalName(item.name)
    setLocalBaseUrl(item.base_url)
    setLocalApi(item.api)
    setLocalKeyAction('keep')
    setLocalKeyVal('')
  }

  const saveLocalProvider = useMutation({
    mutationFn: async () => {
      if (!localModal) return
      if (localModal.mode === 'create') {
        const body: LocalProviderCreateInput = {
          name: localName.trim(),
          base_url: localBaseUrl.trim(),
          api: localApi,
        }
        if (localKeyVal.trim()) body.api_key = localKeyVal.trim()
        return (await api.request('createLocalProvider', { body })).data
      }
      const patch: LocalProviderPatchInput = {
        name: localName.trim(),
        base_url: localBaseUrl.trim(),
        api: localApi,
      }
      if (localKeyAction === 'set' && localKeyVal.trim()) patch.api_key = localKeyVal.trim()
      else if (localKeyAction === 'clear') patch.api_key = null
      return (
        await api.request('patchLocalProvider', {
          params: { id: localModal.item.id },
          body: patch,
        })
      ).data
    },
    onSuccess: saved => {
      setLocalModal(null)
      void queryClient.invalidateQueries({ queryKey: queryKeys.localProviders() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      if (saved) {
        setExpandedModels(prev => ({ ...prev, [saved.id]: (prev[saved.id] ?? 0) + 1 }))
      }
      pushToast('로컬 AI 엔드포인트를 저장했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err, '로컬 AI를 저장하지 못했습니다.'), 'error'),
  })

  const deleteLocalProvider = useMutation({
    mutationFn: async (id: string) => {
      await api.request('deleteLocalProvider', { params: { id } })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.localProviders() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast('로컬 AI 연결을 삭제했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const configuredCount = providers.filter(p => p.configured).length

  return (
    <div>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div>
          <h1 className="flex items-center gap-1.5 text-lg font-extrabold tracking-tight">
            <Plug className="h-4 w-4 text-sky-500" />
            {t('connections.title')}
          </h1>
          <p className="text-xs text-zinc-500">
            {t('connections.subtitle', { count: configuredCount })}
          </p>
        </div>
        <Link
          to="/agents"
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <Bot className="h-3.5 w-3.5 text-violet-500" />
          {t('connections.agentSettings')}
        </Link>
      </header>

      {providersLoading ? (
        <div className="flex justify-center py-14 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : (
        <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
          {systemStatus && (
            <section className="space-y-2.5 p-4">
              <MockToRealBridgeCard status={systemStatus} />
              <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t('connections.credsNotice', { path: systemStatus.credentials_path })}</span>
              </div>
            </section>
          )}
          {/* Group 1: Subscription Login (OAuth) */}
          <section className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-bold">
                  <Sparkles className="h-4 w-4 text-violet-500" />
                  {t('connections.oauthTitle')}
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {t('connections.oauthDesc')}
                </p>
              </div>
              <span className="font-mono text-xs text-zinc-400">{oauthProviders.length}개</span>
            </div>

            <div className="space-y-2.5">
              {oauthProviders.map(provider => {
                const activeLoginId = activeByProvider[provider.id]
                const session = activeLoginId ? loginSessions[activeLoginId] : undefined
                const inProgress =
                  session && session.state !== 'done' && session.state !== 'error'
                const showModels = expandedModels[provider.id] !== undefined

                return (
                  <div
                    key={provider.id}
                    className="rounded-2xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold">{provider.name}</span>
                          <span className="font-mono text-[11px] text-zinc-400">{provider.id}</span>
                          {provider.configured ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              연결됨 ({providerSourceLabel(provider.source)})
                            </span>
                          ) : (
                            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-zinc-900">
                              미연결
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                          모델 {provider.model_count}개
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {provider.configured && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModels(prev =>
                                prev[provider.id] !== undefined
                                  ? (() => {
                                      const next = { ...prev }
                                      delete next[provider.id]
                                      return next
                                    })()
                                  : { ...prev, [provider.id]: 0 },
                              )
                            }
                            className="rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                          >
                            {showModels ? '모델 닫기' : '모델 보기'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={startLogin.isPending || Boolean(inProgress)}
                          onClick={() => startLogin.mutate(provider.id)}
                          className="inline-flex items-center gap-1 rounded-full bg-sky-500 px-3 py-1 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
                        >
                          {inProgress ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ExternalLink className="h-3 w-3" />
                          )}
                          {provider.configured ? '다시 로그인' : '로그인'}
                        </button>
                        {provider.configured && provider.source !== 'env' && (
                          <button
                            type="button"
                            disabled={deleteCredential.isPending}
                            onClick={() => {
                              if (window.confirm(`${provider.name} 연결을 해제할까요?`)) {
                                deleteCredential.mutate(provider.id)
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:border-rose-900/60 dark:text-rose-400"
                          >
                            <Unlink className="h-3 w-3" />
                            연결 해제
                          </button>
                        )}
                      </div>
                    </div>

                    {session && (
                      <OAuthSessionBox
                        session={session}
                        submitting={submitLoginInput.isPending}
                        cancelling={cancelLogin.isPending}
                        onSubmitInput={(loginId, value) =>
                          submitLoginInput.mutate({ loginId, value })
                        }
                        onCancel={loginId => cancelLogin.mutate(loginId)}
                        onDismiss={() => dismissProvider(provider.id)}
                      />
                    )}

                    {showModels && (
                      <ProviderModelsPreview
                        providerId={provider.id}
                        refreshToken={expandedModels[provider.id] ?? 0}
                      />
                    )}
                  </div>
                )
              })}
            </div>

            <p className="mt-2.5 text-[11px] leading-relaxed text-zinc-500">
              참고: 브라우저 콜백은 이 PC의 loopback 주소로 수신됩니다. OpenAI와 OpenAI Codex는
              같은 1455 포트를 사용하므로 동시에 로그인하지 마세요.
            </p>
          </section>

          {/* Group 2: API Keys */}
          <section className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-bold">
                  <KeyRound className="h-4 w-4 text-amber-500" />
                  API 키
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  공급자 단위로 API 키를 등록합니다. 저장된 키는 화면에 다시 표시되지 않습니다.
                </p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={configuredOnly}
                  onChange={e => setConfiguredOnly(e.target.checked)}
                  className="accent-sky-500"
                />
                연결된 항목만
              </label>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={apiSearch}
                onChange={e => setApiSearch(e.target.value)}
                placeholder="공급자 검색 (예: openai, anthropic, google, openrouter, deepseek…)"
                className="w-full rounded-full border border-zinc-200 bg-zinc-50 py-2 pr-4 pl-9 text-xs outline-none focus:border-sky-500 focus:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:focus:bg-black"
              />
            </div>

            <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {apiKeyProviders.map(provider => {
                const isEditing = editingKeyId === provider.id
                const showModels = expandedModels[`key:${provider.id}`] !== undefined
                return (
                  <div
                    key={provider.id}
                    className="rounded-2xl border border-zinc-200 p-3 dark:border-zinc-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold">{provider.name}</span>
                          <span className="font-mono text-[11px] text-zinc-400">{provider.id}</span>
                          {provider.configured && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              {providerSourceLabel(provider.source)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                          모델 {provider.model_count}개
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {provider.configured && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModels(prev => {
                                const k = `key:${provider.id}`
                                if (prev[k] !== undefined) {
                                  const next = { ...prev }
                                  delete next[k]
                                  return next
                                }
                                return { ...prev, [k]: 0 }
                              })
                            }
                            className="rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                          >
                            {showModels ? '모델 닫기' : '모델'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingKeyId(null)
                              setKeyInput('')
                            } else {
                              setEditingKeyId(provider.id)
                              setKeyInput('')
                            }
                          }}
                          className="rounded-full border border-zinc-200 px-3 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                        >
                          {isEditing ? '닫기' : provider.configured ? '키 변경' : '키 입력'}
                        </button>
                        {provider.configured && provider.source === 'stored' && (
                          <button
                            type="button"
                            disabled={deleteCredential.isPending}
                            onClick={() => {
                              if (window.confirm(`${provider.name}에 저장된 API 키를 삭제할까요?`)) {
                                deleteCredential.mutate(provider.id)
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:border-rose-900/60 dark:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                            삭제
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <form
                        className="mt-2.5 flex gap-2"
                        onSubmit={e => {
                          e.preventDefault()
                          const trimmed = keyInput.trim()
                          if (!trimmed) return
                          saveApiKey.mutate({ providerId: provider.id, key: trimmed })
                        }}
                      >
                        <input
                          type="password"
                          autoComplete="off"
                          value={keyInput}
                          onChange={e => setKeyInput(e.target.value)}
                          placeholder={`${provider.name} API 키 입력 (저장 후 표시되지 않음)`}
                          className="flex-1 rounded-xl border border-zinc-200 bg-transparent px-3 py-1.5 font-mono text-xs outline-none focus:border-sky-500 dark:border-zinc-800"
                        />
                        <button
                          type="submit"
                          disabled={!keyInput.trim() || saveApiKey.isPending}
                          className="rounded-full bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
                        >
                          저장
                        </button>
                      </form>
                    )}

                    {showModels && (
                      <ProviderModelsPreview
                        providerId={provider.id}
                        refreshToken={expandedModels[`key:${provider.id}`] ?? 0}
                      />
                    )}
                  </div>
                )
              })}

              {apiKeyProviders.length === 0 && (
                <p className="py-6 text-center text-xs text-zinc-500">
                  조건에 맞는 공급자가 없습니다.
                </p>
              )}
            </div>
          </section>

          {/* Group 3: Local AI (OpenAI-compatible / Anthropic-messages endpoints) */}
          <section className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-bold">
                  <Server className="h-4 w-4 text-emerald-500" />
                  로컬 AI
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  OpenAI 호환(또는 Anthropic 메시지) 로컬 모델 서버를 등록하고 모델을 새로고침합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateLocal}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                엔드포인트 추가
              </button>
            </div>

            {localProviders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 p-5 text-center text-xs text-zinc-500 dark:border-zinc-800">
                <Cpu className="mx-auto mb-2 h-5 w-5 text-zinc-400" />
                <p>등록된 로컬 AI 엔드포인트가 없습니다.</p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  LM Studio, llama.cpp, vLLM 등의 OpenAI 호환 주소를 추가해 보세요.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {localProviders.map(lp => {
                  const summary = providersById.get(lp.id)
                  const refreshCount = expandedModels[lp.id]
                  const showModels = refreshCount !== undefined
                  return (
                    <div
                      key={lp.id}
                      className="rounded-2xl border border-zinc-200 p-3.5 dark:border-zinc-800"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold">{lp.name}</span>
                            <span className="font-mono text-[11px] text-zinc-400">{lp.id}</span>
                            <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {lp.api}
                            </span>
                            {lp.has_api_key && (
                              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                키 설정됨
                              </span>
                            )}
                          </div>
                          <p className="mt-1 break-all font-mono text-xs text-zinc-600 dark:text-zinc-400">
                            {lp.base_url}
                            {summary ? ` · 모델 ${summary.model_count}개` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModels(prev => {
                                if (prev[lp.id] !== undefined) {
                                  const next = { ...prev }
                                  delete next[lp.id]
                                  return next
                                }
                                return { ...prev, [lp.id]: 0 }
                              })
                            }
                            className="rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                          >
                            {showModels ? '모델 닫기' : '모델 보기'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModels(prev => ({
                                ...prev,
                                [lp.id]: (prev[lp.id] ?? 0) + 1,
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
                          >
                            <RefreshCw className="h-3 w-3" />
                            새로고침
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditLocal(lp)}
                            className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
                          >
                            <Pencil className="h-3 w-3" />
                            수정
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`"${lp.name}" 로컬 연결을 삭제할까요?`)) {
                                deleteLocalProvider.mutate(lp.id)
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:border-rose-900/60 dark:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                            삭제
                          </button>
                        </div>
                      </div>

                      {showModels && (
                        <ProviderModelsPreview providerId={lp.id} refreshToken={refreshCount} />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Security & Remote Data Transmission Notices */}
          <section className="space-y-2.5 p-4">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                자격 증명 저장 안내
              </p>
              <p className="mt-1 leading-relaxed">
                등록한 API 키와 OAuth 토큰은 서버 데이터 폴더의{' '}
                <code className="font-mono">data/credentials.json</code> 파일에 Pi{' '}
                <code className="font-mono">auth.json</code> 형식의 평문으로 저장됩니다. 비밀 값은
                HTTP 응답·로그·WebSocket에 포함되지 않으며, 공용 PC에서는 환경 변수 사용을
                권장합니다.
              </p>
            </div>

            <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
              <p className="font-bold">외부 모델 서버 전송 범위 안내</p>
              <p className="mt-1 leading-relaxed">
                에이전트 호출 시 질문, 인용한 원문, 이전 대화 일부와 활성화된 읽기 전용 논문 도구의
                결과가 연결된 모델 서버로 전송됩니다. 읽기 도구는 아직 타임라인에서 열지 않은
                본문도 조회할 수 있습니다.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* Local AI Create/Edit Modal */}
      {localModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setLocalModal(null)}
        >
          <form
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
            onClick={e => e.stopPropagation()}
            onSubmit={e => {
              e.preventDefault()
              if (localName.trim() && localBaseUrl.trim()) saveLocalProvider.mutate()
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {localModal.mode === 'create' ? '로컬 AI 엔드포인트 추가' : '로컬 AI 수정'}
              </h3>
              <button
                type="button"
                onClick={() => setLocalModal(null)}
                className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-500">이름</label>
              <input
                type="text"
                required
                value={localName}
                onChange={e => setLocalName(e.target.value)}
                placeholder="예: 내 로컬 서버"
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-500">
                Base URL (v1 API는 /v1 포함)
              </label>
              <input
                type="url"
                required
                value={localBaseUrl}
                onChange={e => setLocalBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:1234/v1"
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                <span>예시 주소:</span>
                {LOCAL_URL_EXAMPLES.map(ex => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => setLocalBaseUrl(ex.url)}
                    className="rounded-full border border-zinc-200 px-2 py-0.5 font-mono text-[10px] hover:border-sky-500 hover:text-sky-600 dark:border-zinc-800"
                  >
                    {ex.label}: {ex.url}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-500">API 형식</label>
              <select
                value={localApi}
                onChange={e => setLocalApi(e.target.value as LocalApiType)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 font-mono text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
              >
                <option value="openai-completions">openai-completions (기본)</option>
                <option value="openai-responses">openai-responses</option>
                <option value="anthropic-messages">anthropic-messages</option>
              </select>
            </div>

            {localModal.mode === 'create' ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">
                  API 키 (선택 — 필요 없는 서버는 비워두세요)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={localKeyVal}
                  onChange={e => setLocalKeyVal(e.target.value)}
                  placeholder="선택 입력"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-zinc-800"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-zinc-500">API 키 변경</label>
                <select
                  value={localKeyAction}
                  onChange={e => setLocalKeyAction(e.target.value as 'keep' | 'set' | 'clear')}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <option value="keep">
                    현재 유지 ({localModal.item.has_api_key ? '키 설정됨' : '키 없음'})
                  </option>
                  <option value="set">새 키 입력</option>
                  {localModal.item.has_api_key && <option value="clear">키 삭제</option>}
                </select>
                {localModal.item.has_api_key &&
                  localBaseUrl.trim().replace(/\/+$/u, '') !== localModal.item.base_url && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {t('connections.urlChangedWarn')}
                    </p>
                  )}
                {localKeyAction === 'set' && (
                  <input
                    type="password"
                    autoComplete="off"
                    value={localKeyVal}
                    onChange={e => setLocalKeyVal(e.target.value)}
                    placeholder="새 API 키 입력"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-zinc-800"
                  />
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLocalModal(null)}
                className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={!localName.trim() || !localBaseUrl.trim() || saveLocalProvider.isPending}
                className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
              >
                저장
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
