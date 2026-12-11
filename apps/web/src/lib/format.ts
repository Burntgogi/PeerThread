import type { AgentThread } from '@xpaper/shared'
import { getLocale, t } from './i18n'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let val = bytes / 1024
  let i = 0
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024
    i += 1
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const sec = Math.max(0, Math.floor(diffMs / 1000))
  if (sec < 60) return t('time.justNow')
  const min = Math.floor(sec / 60)
  if (min < 60) return t('time.minutesAgo', { n: min })
  const hour = Math.floor(min / 60)
  if (hour < 24) return t('time.hoursAgo', { n: hour })
  const day = Math.floor(hour / 24)
  if (day < 7) return t('time.daysAgo', { n: day })
  const localeTag = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' }[getLocale()]
  return new Date(iso).toLocaleDateString(localeTag, { month: 'short', day: 'numeric' })
}

export function shortTitle(title: string, max = 36): string {
  return title.length <= max ? title : `${title.slice(0, max - 1)}…`
}

export function paperInitial(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return 'P'
  return Array.from(trimmed)[0]?.toUpperCase() ?? 'P'
}

export function ingestStageLabel(stage: 'extract' | 'structure' | 'shred' | 'index'): string {
  return {
    extract: t('stage.extract'),
    structure: t('stage.structure'),
    shred: t('stage.shred'),
    index: t('stage.index'),
  }[stage]
}

export function collectionKindLabel(kind: 'project' | 'folder' | 'list'): string {
  return {
    project: '프로젝트',
    folder: '폴더',
    list: '리스트',
  }[kind]
}

export function jobStatusLabel(status: string): string {
  return (
    {
      queued: '대기 중',
      running: '작성 중',
      done: '완료',
      failed: '실패',
      cancelled: '취소됨',
      timeout: '시간 초과',
    }[status] ?? status
  )
}

export function mediaTypeLabel(type: 'figure' | 'table' | 'equation'): string {
  return {
    figure: '그림',
    table: '표',
    equation: '수식',
  }[type]
}

export function agentThreadKindLabel(kind: AgentThread['kind']): string {
  return {
    key_points: '핵심 정리',
    section_summary: '섹션 요약',
    explain_like_student: '학생 눈높이 설명',
    reproducibility_audit: '재현성 점검',
  }[kind]
}

export function providerSourceLabel(source: 'stored' | 'env' | 'oauth' | null): string {
  if (source === 'oauth') return t('providerSource.oauth')
  if (source === 'stored') return t('providerSource.stored')
  if (source === 'env') return t('providerSource.env')
  return t('providerSource.none')
}

export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`
  return String(tokens)
}

export function formatUsdCost(cost: number): string {
  if (cost === 0) return '$0'
  if (cost < 0.01) return `$${cost.toFixed(4)}`
  return `$${cost.toFixed(2)}`
}
