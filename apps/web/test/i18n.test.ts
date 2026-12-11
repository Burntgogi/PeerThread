import { describe, expect, it } from 'vitest'
import { DICTIONARIES, LOCALES, normalizeLocale, translate, type MessageKey } from '../src/lib/i18n'

describe('i18n dictionaries (ko, en, ja, zh-Hans, zh-Hant)', () => {
  const baseKeys = Object.keys(DICTIONARIES.ko).sort() as MessageKey[]

  it('registers all 5 target locales', () => {
    expect(LOCALES.map(l => l.id)).toEqual(['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'])
  })

  it('keeps identical non-empty message keys and placeholders across all 5 locales', () => {
    for (const locale of LOCALES) {
      const dict = DICTIONARIES[locale.id]
      expect(Object.keys(dict).sort()).toEqual(baseKeys)
      for (const key of baseKeys) {
        expect(dict[key].trim().length, `${locale.id}:${key}`).toBeGreaterThan(0)
        const expectedVars = [...DICTIONARIES.ko[key].matchAll(/\{(\w+)\}/gu)].map(m => m[1]).sort()
        const actualVars = [...dict[key].matchAll(/\{(\w+)\}/gu)].map(m => m[1]).sort()
        expect(actualVars, `${locale.id}:${key} placeholders`).toEqual(expectedVars)
      }
    }
  })

  it('normalizes browser locale tags including Simplified and Traditional Chinese', () => {
    expect(normalizeLocale('en-US')).toBe('en')
    expect(normalizeLocale('ja-JP')).toBe('ja')
    expect(normalizeLocale('zh-CN')).toBe('zh-Hans')
    expect(normalizeLocale('zh-SG')).toBe('zh-Hans')
    expect(normalizeLocale('zh-TW')).toBe('zh-Hant')
    expect(normalizeLocale('zh-HK')).toBe('zh-Hant')
    expect(normalizeLocale('zh-Hant')).toBe('zh-Hant')
    expect(normalizeLocale('ko-KR')).toBe('ko')
  })

  it('interpolates variables in every locale', () => {
    expect(translate('en', 'onboarding.badge', { done: 2, total: 4 })).toBe('Quickstart Guide (2/4)')
    expect(translate('ja', 'onboarding.badge', { done: 2, total: 4 })).toBe('スタートガイド (2/4)')
    expect(translate('zh-Hans', 'onboarding.badge', { done: 2, total: 4 })).toBe('快速上手指南 (2/4)')
    expect(translate('zh-Hant', 'onboarding.badge', { done: 2, total: 4 })).toBe('快速上手指南 (2/4)')
  })
})
