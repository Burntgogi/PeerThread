import { useMemo, useState } from 'react'
import { Link, useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Heart, Layers, Search, Bot, Keyboard, BookOpen } from 'lucide-react'
import { api } from '../../lib/api'
import { readingOrigin } from '../../lib/readTracker'
import { queryKeys } from '../../lib/queryKeys'
import { filterOutlineSections } from '../../lib/timelineNoise'
import { useI18n } from '../../lib/i18n'

export function RightPanel() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const location = useLocation()
  const [, setSearchParams] = useSearchParams()
  const [quickQ, setQuickQ] = useState('')
  const paperMatch = useMatch('/papers/:id')
  const paperId = paperMatch?.params.id ? Number(paperMatch.params.id) : null

  const { data: today } = useQuery({
    queryKey: queryKeys.today(),
    queryFn: async () => (await api.request('today')).data,
  })

  const { data: agentsData } = useQuery({
    queryKey: queryKeys.agents(),
    queryFn: async () => (await api.request('agents')).data.items,
  })

  const { data: paper } = useQuery({
    queryKey: queryKeys.paper(paperId ?? 0),
    queryFn: async () => (await api.request('getPaper', { params: { id: String(paperId!) } })).data,
    enabled: Boolean(paperId && Number.isFinite(paperId)),
  })

  const { data: outline } = useQuery({
    queryKey: queryKeys.outline(paperId ?? 0, paper?.revision),
    queryFn: async () => (await api.request('outline', { params: { id: String(paperId!) } })).data,
    enabled: Boolean(paperId && paper?.status === 'ready'),
  })

  const filteredOutline = useMemo(
    () => (outline ? filterOutlineSections(outline.sections) : null),
    [outline],
  )

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = quickQ.trim()
    if (!trimmed) return
    navigate(`/search?q=${encodeURIComponent(trimmed)}`)
    setQuickQ('')
  }

  return (
    <aside className="sticky top-0 hidden h-screen w-[320px] shrink-0 overflow-y-auto px-4 py-3 min-[1000px]:block">
      <div className="space-y-4">
        {/* Quick Search */}
        <form onSubmit={handleSearch} className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={quickQ}
            onChange={e => setQuickQ(e.target.value)}
            placeholder={t('panel.searchPlaceholder')}
            className="w-full rounded-full border border-transparent bg-zinc-100 py-2.5 pr-4 pl-10 text-sm outline-none transition-colors focus:border-sky-500 focus:bg-white dark:bg-zinc-900 dark:focus:bg-black"
          />
        </form>

        {/* Contextual Outline when reading a paper */}
        {paper && outline && (
          <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-bold">
                <BookOpen className="h-4 w-4 text-sky-500" />
                {t('panel.outline')}
              </h2>
              <span className="font-mono text-[11px] text-zinc-500">
                {paper.read_seq}/{paper.post_count}
              </span>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
              {(filteredOutline?.sections ?? []).map(sec => {
                const revealed = sec.first_seq <= paper.revealed_seq
                const readDone = sec.last_seq <= paper.read_seq
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => {
                      if (revealed) {
                        setSearchParams({ seq: String(sec.first_seq) }, { state: { readingOrigin: location.state?.readingOrigin ?? readingOrigin() } })
                      } else {
                        setSearchParams(previous => {
                          const next = new URLSearchParams(previous)
                          next.set('peek', String(sec.first_seq))
                          return next
                        }, { state: { ...location.state, inPaperPreview: true } })
                      }
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                      revealed
                        ? 'hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                        : 'text-sky-700 dark:text-sky-400'
                    }`}
                    style={{ paddingLeft: `${Math.min(sec.level - 1, 2) * 10 + 8}px` }}
                  >
                    <span className="truncate font-medium">
                      {readDone ? '✓ ' : ''}
                      {sec.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                      #{sec.first_seq}–{sec.last_seq}{!revealed && ` · ${t('panel.preview')}`}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* Today Card */}
        <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold">{t('panel.today')}</h2>
            {today && <span className="font-mono text-[11px] text-zinc-500">{today.day}</span>}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-white p-3 dark:bg-zinc-950">
              <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                <Layers className="h-3.5 w-3.5 text-sky-500" />
                {t('panel.batchesOpened')}
              </div>
              <p className="mt-1 text-xl font-extrabold tabular-nums">
                {today?.batches ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3 dark:bg-zinc-950">
              <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                <Heart className="h-3.5 w-3.5 text-rose-500" />
                {t('panel.likes')}
              </div>
              <p className="mt-1 text-xl font-extrabold tabular-nums">
                {today?.likes ?? 0}
              </p>
            </div>
          </div>
        </section>

        {/* Active Agents */}
        <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <Bot className="h-4 w-4 text-violet-500" />
              {t('panel.activeAgents')}
            </h2>
            <div className="flex items-center gap-2 text-xs font-medium">
              <Link to="/connections" className="text-zinc-500 hover:text-sky-600 dark:hover:text-sky-400">
                {t('nav.connections')}
              </Link>
              <Link to="/agents" className="text-sky-600 hover:underline dark:text-sky-400">
                {t('common.manage')}
              </Link>
            </div>
          </div>
          <div className="space-y-2">
            {(agentsData ?? []).filter(a => a.enabled).slice(0, 4).map(agent => (
              <div key={agent.id} className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm dark:bg-violet-950">
                  {agent.avatar || agent.display_name.slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">{agent.display_name}</p>
                  <p className="truncate font-mono text-[11px] text-zinc-500">
                    @{agent.handle} ·{' '}
                    {agent.adapter === 'pi'
                      ? `${agent.config.provider}/${agent.config.model}`
                      : t('common.mockBadge')}
                  </p>
                </div>
              </div>
            ))}
            {agentsData && agentsData.filter(a => a.enabled).length === 0 && (
              <p className="text-xs text-zinc-500">{t('panel.noActiveAgents')}</p>
            )}
          </div>
        </section>

        {/* Keyboard shortcuts */}
        <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
          <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-zinc-600 dark:text-zinc-400">
            <Keyboard className="h-3.5 w-3.5" />
            {t('panel.shortcuts')}
          </h2>
          <dl className="grid grid-cols-2 gap-y-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">J</kbd> / <kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">K</kbd> {t('panel.shortcut.move')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">L</kbd> {t('panel.shortcut.like')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">M</kbd> {t('panel.shortcut.likeNote')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">R</kbd> {t('panel.shortcut.reply')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">Enter</kbd> {t('panel.shortcut.thread')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">N</kbd> {t('panel.shortcut.reveal')}</div>
            <div><kbd className="rounded bg-zinc-200 px-1 font-mono dark:bg-zinc-800">/</kbd> {t('panel.shortcut.search')}</div>
          </dl>
        </section>
      </div>
    </aside>
  )
}
