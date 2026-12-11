import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, Eye, Search, X } from 'lucide-react'
import type { ProviderModelItem } from '../../lib/api'
import { formatContextWindow, formatUsdCost } from '../../lib/format'
import {
  filterModelsByQuery,
  groupProviderModels,
  splitModelId,
} from '../../lib/modelCatalog'

interface ModelCatalogPickerProps {
  models: ProviderModelItem[]
  mode: 'browse' | 'select'
  selectedModelId?: string
  isOauthOrFree?: boolean
  onSelect?: (modelId: string) => void
  onCopyId?: (modelId: string) => void
  maxHeightClass?: string
}

export function ModelCatalogPicker({
  models,
  mode,
  selectedModelId,
  isOauthOrFree = false,
  onSelect,
  onCopyId,
  maxHeightClass = 'max-h-72',
}: ModelCatalogPickerProps) {
  const [query, setQuery] = useState('')
  const [activeGroup, setActiveGroup] = useState<string>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [copyFailed, setCopyFailed] = useState(false)
  useEffect(() => {
    if (!copiedId) return
    const timer = setTimeout(() => setCopiedId(null), 1500)
    return () => clearTimeout(timer)
  }, [copiedId])

  const allGroups = useMemo(() => groupProviderModels(models), [models])
  const effectiveGroup =
    activeGroup === 'all' || allGroups.some(g => g.id === activeGroup) ? activeGroup : 'all'

  const filteredModels = useMemo(() => {
    const byQuery = filterModelsByQuery(models, query)
    if (effectiveGroup === 'all') return byQuery
    const groupIds = new Set(
      (allGroups.find(g => g.id === effectiveGroup)?.models ?? []).map(m => m.id),
    )
    return byQuery.filter(m => groupIds.has(m.id))
  }, [models, query, effectiveGroup, allGroups])

  const groupedFiltered = useMemo(() => {
    if (effectiveGroup !== 'all') {
      return [
        {
          id: effectiveGroup,
          label: effectiveGroup,
          models: filteredModels,
        },
      ]
    }
    return groupProviderModels(filteredModels)
  }, [effectiveGroup, filteredModels])

  const showGroupPills = allGroups.length > 1 && models.length >= 6
  const showGroupHeaders = effectiveGroup === 'all' && groupedFiltered.length > 1

  const handleCopy = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id)
      setCopyFailed(false)
      setCopiedId(id)
      onCopyId?.(id)
    } catch {
      setCopiedId(null)
      setCopyFailed(true)
    }
  }

  return (
    <div className="space-y-2">
      {copyFailed && <p role="status" className="text-xs text-amber-700">복사하지 못했습니다. 모델 ID를 선택해 직접 복사하세요.</p>}
      {/* Search bar + live count */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            aria-label="모델 검색"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="모델 검색 (공백으로 다중 키워드, 예: gpt, claude, gemini, llama)…"
            className="w-full rounded-xl border border-zinc-200 bg-white py-1.5 pr-7 pl-8 text-xs outline-none focus:border-sky-500 dark:border-zinc-800 dark:bg-zinc-950"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <span className="shrink-0 font-mono text-[11px] text-zinc-500">
          {filteredModels.length}/{models.length}
        </span>
      </div>

      {/* Group filter pills */}
      {showGroupPills && (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            aria-pressed={effectiveGroup === 'all'}
            onClick={() => setActiveGroup('all')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
              effectiveGroup === 'all'
                ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:border-sky-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400'
            }`}
          >
            전체 ({models.length})
          </button>
          {allGroups.map(g => (
            <button
              key={g.id}
              type="button"
              aria-pressed={effectiveGroup === g.id}
              onClick={() => setActiveGroup(g.id)}
              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                effectiveGroup === g.id
                  ? 'bg-sky-500 text-white'
                  : 'border border-zinc-200 bg-white text-zinc-600 hover:border-sky-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400'
              }`}
            >
              {g.label} <span className="opacity-75">({g.models.length})</span>
            </button>
          ))}
        </div>
      )}

      {/* Scrollable grouped list with full non-truncated long model IDs */}
      {filteredModels.length === 0 ? (
        <p className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50">
          "{query}" 조건에 맞는 모델이 없습니다.
        </p>
      ) : (
        <div
          className={`${maxHeightClass} space-y-2 overflow-y-auto rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-2 dark:border-zinc-800 dark:bg-zinc-900/60`}
        >
          {groupedFiltered.map(group => (
            <div key={group.id} className="space-y-1">
              {showGroupHeaders && (
                <div className="sticky top-0 z-10 flex items-center justify-between rounded-lg bg-zinc-200/90 px-2 py-1 font-mono text-[10px] font-bold tracking-wide text-zinc-700 backdrop-blur dark:bg-zinc-800/95 dark:text-zinc-300">
                  <span>{group.label}</span>
                  <span>{group.models.length}개</span>
                </div>
              )}

              {group.models.map(m => {
                const { prefix, stem } = splitModelId(m.id)
                const isSelected = mode === 'select' && selectedModelId === m.id
                const showPrice = !isOauthOrFree && (m.cost.input > 0 || m.cost.output > 0)

                const rowContent = (
                  <div className="flex w-full flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 break-all font-mono text-[12px] leading-snug">
                        {prefix && (
                          <span className="mr-1 inline-block rounded bg-sky-500/12 px-1 py-0 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                            {prefix}/
                          </span>
                        )}
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {stem}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-500">
                        <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 dark:bg-zinc-800 dark:text-zinc-300">
                          {formatContextWindow(m.context_window)}
                        </span>
                        {m.reasoning && (
                          <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-sans font-semibold text-violet-700 dark:text-violet-300">
                            추론
                          </span>
                        )}
                        {m.input.includes('image') && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 font-sans font-semibold text-sky-700 dark:text-sky-300">
                            <Eye className="h-2.5 w-2.5" />
                            비전
                          </span>
                        )}
                        {mode === 'browse' && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              void handleCopy(m.id)
                            }}
                            title={`모델 ID 복사: ${m.id}`}
                            aria-label={`${m.id} 복사`}
                            className="rounded p-1 text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            {copiedId === m.id ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      {m.name && m.name !== m.id ? (
                        <span className="break-words">{m.name}</span>
                      ) : (
                        <span />
                      )}
                      {showPrice ? (
                        <span className="font-mono text-[10px]">
                          {formatUsdCost(m.cost.input)}/{formatUsdCost(m.cost.output)}
                        </span>
                      ) : mode === 'select' ? (
                        <span className="font-mono text-[10px]">구독/무료</span>
                      ) : null}
                    </div>
                  </div>
                )

                if (mode === 'select') {
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={m.id}
                      aria-pressed={isSelected}
                      onClick={() => onSelect?.(m.id)}
                      className={`block w-full rounded-xl border px-2.5 py-2 text-left transition-colors ${
                        isSelected
                          ? 'border-sky-500 bg-sky-500/12 ring-1 ring-sky-500/30 dark:bg-sky-500/15'
                          : 'border-transparent bg-white/70 hover:border-zinc-300 hover:bg-white dark:bg-zinc-950/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-950'
                      }`}
                    >
                      {rowContent}
                    </button>
                  )
                }

                return (
                  <div
                    key={m.id}
                    title={m.id}
                    className="rounded-xl border border-transparent bg-white/80 px-2.5 py-2 transition-colors hover:border-zinc-200 dark:bg-zinc-950/70 dark:hover:border-zinc-800"
                  >
                    {rowContent}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
