import { useSyncExternalStore } from 'react'
import { en } from './en'
import { ja } from './ja'
import { ko, type MessageKey, type Messages } from './ko'
import { zhHans } from './zh-Hans'
import { zhHant } from './zh-Hant'

export type Locale = 'ko' | 'en' | 'ja' | 'zh-Hans' | 'zh-Hant'
export type { MessageKey, Messages }

export const LOCALES: ReadonlyArray<{ id: Locale; label: string; short: string }> = [
  { id: 'ko', label: '한국어', short: 'KO' },
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'ja', label: '日本語', short: 'JA' },
  { id: 'zh-Hans', label: '简体中文', short: '简中' },
  { id: 'zh-Hant', label: '繁體中文', short: '繁中' },
]

export const DICTIONARIES: Record<Locale, Messages> = {
  ko,
  en,
  ja,
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
}

const STORAGE_KEY = 'xpaper:locale'
const listeners = new Set<() => void>()

export function normalizeLocale(input: string | null | undefined): Locale | null {
  if (!input) return null
  const lower = input.trim().toLowerCase()
  if (lower === 'ko' || lower.startsWith('ko-')) return 'ko'
  if (lower === 'en' || lower.startsWith('en-')) return 'en'
  if (lower === 'ja' || lower.startsWith('ja-')) return 'ja'
  if (
    lower === 'zh-hant' ||
    lower === 'zh-tw' ||
    lower === 'zh-hk' ||
    lower === 'zh-mo' ||
    lower.includes('hant')
  ) {
    return 'zh-Hant'
  }
  if (lower === 'zh' || lower === 'zh-hans' || lower === 'zh-cn' || lower === 'zh-sg' || lower.startsWith('zh-')) {
    return 'zh-Hans'
  }
  return null
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'ko'
  try {
    const saved = normalizeLocale(window.localStorage.getItem(STORAGE_KEY))
    if (saved) return saved
  } catch { /* ignore storage errors */ }
  const nav = typeof navigator !== 'undefined' ? normalizeLocale(navigator.language) : null
  return nav ?? 'ko'
}

let currentLocale: Locale = detectInitialLocale()

function syncDocumentLang(locale: Locale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale
  }
}
syncDocumentLang(currentLocale)

export function getLocale(): Locale {
  return currentLocale
}

export function setLocale(next: Locale): void {
  if (next === currentLocale) return
  currentLocale = next
  syncDocumentLang(next)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch { /* ignore storage errors */ }
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[locale] ?? ko
  let text = dict[key] ?? ko[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v))
    }
  }
  return text
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(currentLocale, key, vars)
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, getLocale, () => 'ko' as Locale)
  return {
    locale,
    setLocale,
    t: (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars),
  }
}
