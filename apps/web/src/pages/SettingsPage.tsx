import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HardDrive, Loader2, RotateCcw, Save, ShieldAlert, Trash2 } from 'lucide-react'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { formatBytes } from '../lib/format'
import { useUiStore, type ThemeMode } from '../lib/uiStore'
import { LOCALES, useI18n } from '../lib/i18n'
import { LibraryBackup } from '../components/library/LibraryBackup'

export function SettingsPage() {
  const { locale, setLocale, t } = useI18n()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const theme = useUiStore(s => s.theme)
  const setTheme = useUiStore(s => s.setTheme)

  const { data: settings, isLoading } = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: async () => (await api.request('settings')).data,
  })

  const { data: storage } = useQuery({
    queryKey: queryKeys.storage(),
    queryFn: async () => (await api.request('storage')).data,
  })

  const { data: systemStatus } = useQuery({
    queryKey: queryKeys.status(),
    queryFn: async () => (await api.request('status')).data,
  })

  const reopenOnboardingMutation = useMutation({
    mutationFn: async () =>
      (await api.request('updateOnboarding', { body: { dismissed: false } })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
      pushToast(t('settings.reopenGuideToast'), 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const [batchSize, setBatchSize] = useState(30)
  const [mode, setMode] = useState<'stack' | 'append'>('stack')
  const [minLen, setMinLen] = useState(40)
  const [targetLen, setTargetLen] = useState(120)
  const [keepMax, setKeepMax] = useState(200)
  const [hardMax, setHardMax] = useState(280)
  const [keepPdf, setKeepPdf] = useState(true)

  useEffect(() => {
    if (!settings) return
    setBatchSize(settings.timeline.batch_size)
    setMode(settings.timeline.mode)
    setMinLen(settings.shred.min)
    setTargetLen(settings.shred.target)
    setKeepMax(settings.shred.keep_max)
    setHardMax(settings.shred.hard_max)
    setKeepPdf(settings.storage.keep_pdf)
  }, [settings])

  const updateMutation = useMutation({
    mutationFn: async () =>
      (
        await api.request('updateSettings', {
          body: {
            timeline: { batch_size: Number(batchSize), mode },
            shred: {
              min: Number(minLen),
              target: Number(targetLen),
              keep_max: Number(keepMax),
              hard_max: Number(hardMax),
            },
            storage: { keep_pdf: keepPdf },
          },
        })
      ).data,
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.settings(), updated)
      pushToast('설정을 저장했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const cleanupMutation = useMutation({
    mutationFn: async (opts: { old_jobs?: boolean; vacuum?: boolean }) =>
      (await api.request('cleanup', { body: opts })).data,
    onSuccess: usage => {
      queryClient.setQueryData(queryKeys.storage(), usage)
      pushToast('저장소 정리를 완료했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const shredValid = minLen <= targetLen && targetLen <= keepMax && keepMax <= hardMax
  const totalBytes = storage
    ? storage.db_bytes + storage.wal_bytes + storage.shm_bytes + storage.pdf_bytes + storage.tmp_bytes + storage.cache_bytes
    : 0

  return (
    <div>
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <h1 className="text-lg font-extrabold tracking-tight">{t('settings.title')}</h1>
      </header>

      {isLoading ? (
        <div className="flex justify-center py-14 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : (
        <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
          {/* Language */}
          <section className="p-4">
            <h2 className="mb-1 text-sm font-bold">{t('settings.language')}</h2>
            <p className="mb-2.5 text-xs text-zinc-500">{t('settings.languageDesc')}</p>
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-zinc-200 p-1 text-xs dark:border-zinc-800">
              {LOCALES.map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLocale(item.id)}
                  className={`rounded-lg px-3 py-1.5 font-semibold ${
                    locale === item.id
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          {/* Theme */}
          <section className="p-4">
            <h2 className="mb-2 text-sm font-bold">{t('settings.theme')}</h2>
            <div className="inline-flex rounded-xl border border-zinc-200 p-1 text-xs dark:border-zinc-800">
              {([
                ['system', t('settings.theme.system')],
                ['light', t('settings.theme.light')],
                ['dark', t('settings.theme.dark')],
              ] as Array<[ThemeMode, string]>).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setTheme(val)}
                  className={`rounded-lg px-3 py-1.5 font-semibold ${
                    theme === val
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          {/* Timeline Settings */}
          <section className="space-y-3 p-4">
            <h2 className="text-sm font-bold">타임라인</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">
                  묶음 크기 (5~100)
                </label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={batchSize}
                  onChange={e => setBatchSize(Number(e.target.value))}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm dark:border-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">표시 모드</label>
                <select
                  value={mode}
                  onChange={e => setMode(e.target.value as 'stack' | 'append')}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <option value="stack">stack (새 묶음 위로 쌓기)</option>
                  <option value="append">append (아래로 이어 붙이기)</option>
                </select>
              </div>
            </div>
          </section>

          {/* Shred Settings */}
          <section className="space-y-3 p-4">
            <div>
              <h2 className="text-sm font-bold">게시물 분할 파라미터 (글자 수)</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                새 PDF는 이 설정으로 분석합니다. 기존 논문에는 서재 메뉴의 ‘다시 분석하기’로 적용할 수 있습니다.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">최소 (min)</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={minLen}
                  onChange={e => setMinLen(Number(e.target.value))}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">목표 (target)</label>
                <input
                  type="number"
                  min={20}
                  max={500}
                  value={targetLen}
                  onChange={e => setTargetLen(Number(e.target.value))}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">문장 보존 (keep_max)</label>
                <input
                  type="number"
                  min={20}
                  max={800}
                  value={keepMax}
                  onChange={e => setKeepMax(Number(e.target.value))}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">최대 (hard_max)</label>
                <input
                  type="number"
                  min={20}
                  max={1000}
                  value={hardMax}
                  onChange={e => setHardMax(Number(e.target.value))}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800"
                />
              </div>
            </div>
            {!shredValid && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                분할 길이는 min ≤ target ≤ keep_max ≤ hard_max 순서여야 합니다.
              </p>
            )}

            <label className="flex items-center gap-2 pt-1 text-xs">
              <input
                type="checkbox"
                checked={keepPdf}
                onChange={e => setKeepPdf(e.target.checked)}
                className="accent-sky-500"
              />
              업로드한 원본 PDF 보관 (원문 보기 링크 사용)
            </label>

            <div className="pt-2">
              <button
                type="button"
                disabled={!shredValid || updateMutation.isPending}
                onClick={() => updateMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                설정 저장
              </button>
            </div>
          </section>

          {/* Storage Usage & Cleanup */}
          <section className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-bold">
                <HardDrive className="h-4 w-4 text-sky-500" />
                저장 공간 사용량
              </h2>
              <span className="font-mono text-xs font-bold">{formatBytes(totalBytes)}</span>
            </div>

            {storage && (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">SQLite DB</span>
                    <p className="mt-0.5 font-mono font-bold">{formatBytes(storage.db_bytes)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">WAL 로그</span>
                    <p className="mt-0.5 font-mono font-bold">{formatBytes(storage.wal_bytes)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">SHM 인덱스</span>
                    <p className="mt-0.5 font-mono font-bold">{formatBytes(storage.shm_bytes)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">원본 PDF</span>
                    <p className="mt-0.5 font-mono font-bold">{formatBytes(storage.pdf_bytes)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">임시 파일 (tmp)</span>
                    <p className="mt-0.5 font-mono font-bold">{formatBytes(storage.tmp_bytes)}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-200 p-2.5 dark:border-zinc-800">
                    <span className="text-zinc-500">항목 수</span>
                    <p className="mt-0.5 font-mono font-bold">
                      논문 {storage.papers} · 글 {storage.posts}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={cleanupMutation.isPending}
                    onClick={() => cleanupMutation.mutate({ old_jobs: true })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    30일 지난 작업·알림 정리
                  </button>
                  <button
                    type="button"
                    disabled={cleanupMutation.isPending}
                    onClick={() => cleanupMutation.mutate({ vacuum: true })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                  >
                    DB 공간 회수 (VACUUM)
                  </button>
                  <button
                    type="button"
                    disabled={cleanupMutation.isPending}
                    onClick={() => cleanupMutation.mutate({ old_jobs: true, vacuum: true })}
                    className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950"
                  >
                    전체 정리
                  </button>
                </div>
              </>
            )}
          </section>

          <LibraryBackup />

          {/* System & Onboarding Info */}
          {systemStatus && (
            <section className="p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold">{t('settings.systemTitle')}</h2>
                <button
                  type="button"
                  disabled={reopenOnboardingMutation.isPending}
                  onClick={() => reopenOnboardingMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t('settings.reopenGuide')}
                </button>
              </div>
              <dl className="grid grid-cols-1 gap-2 rounded-2xl border border-zinc-200 p-3 text-xs sm:grid-cols-2 dark:border-zinc-800">
                <div>
                  <dt className="text-zinc-500">{t('settings.runtime')}</dt>
                  <dd className="mt-0.5 font-mono font-semibold">
                    Pi {systemStatus.pi_version} · {systemStatus.node_version}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500">{t('settings.libraryState')}</dt>
                  <dd className="mt-0.5 font-mono font-semibold">
                    {t('settings.libraryStateValue', {
                      db: systemStatus.db_version,
                      papers: systemStatus.papers_count,
                      providers: systemStatus.configured_providers.length,
                    })}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-zinc-500">{t('settings.dataDir')}</dt>
                  <dd className="mt-0.5 break-all font-mono text-[11px]">{systemStatus.data_dir}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-zinc-500">{t('settings.credentialsPath')}</dt>
                  <dd className="mt-0.5 break-all font-mono text-[11px]">
                    {systemStatus.credentials_path}
                  </dd>
                </div>
              </dl>
            </section>
          )}

          {/* Security / Credential Storage Notice */}
          <section className="p-4">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                보안 및 자격 증명 저장 안내
              </p>
              <p className="mt-1 leading-relaxed">
                서재는 이 PC의 로컬 주소(127.0.0.1)에서 열립니다. 원격 기기용 로그인과 휴대폰 동기화는 제공하지 않습니다.
              </p>
              <p className="mt-1 leading-relaxed">
                <Link to="/connections" className="font-semibold underline">
                  연결 화면
                </Link>
                에서 등록한 API 키와 OAuth 토큰은 서버의{' '}
                <code className="font-mono">data/credentials.json</code> 파일에 Pi{' '}
                <code className="font-mono">auth.json</code> 형식의 평문으로 저장됩니다. 비밀 값은
                응답·로그·WebSocket에 포함되지 않으며, 공용 PC에서는 환경 변수 설정을 권장합니다.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
