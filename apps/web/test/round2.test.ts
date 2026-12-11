import { describe, expect, it, vi } from 'vitest'
import { MediaLruCache } from '../src/lib/mediaLru.ts'
import { computeMediaCrop } from '../src/lib/mediaMath.ts'
import {
  initialLoginState,
  reduceDismissLogin,
  reduceLoginEvent,
  reduceRegisterLogin,
} from '../src/lib/loginStore.ts'

describe('MediaLruCache', () => {
  it('evicts the least recently used entry when exceeding maxEntries and invokes onEvict', () => {
    const evicted: Array<[string, string]> = []
    const cache = new MediaLruCache<string>(3, (key, val) => evicted.push([key, val]))

    cache.set('a', 'blob:a')
    cache.set('b', 'blob:b')
    cache.set('c', 'blob:c')
    // Touch 'a' so 'b' becomes LRU
    expect(cache.get('a')).toBe('blob:a')

    cache.set('d', 'blob:d')

    expect(cache.size).toBe(3)
    expect(cache.has('b')).toBe(false)
    expect(cache.keys()).toEqual(['c', 'a', 'd'])
    expect(evicted).toEqual([['b', 'blob:b']])
  })

  it('releases old resource on overwrite, deleteByPrefix, and clear', () => {
    const onEvict = vi.fn()
    const cache = new MediaLruCache<string>(40, onEvict)

    cache.set('1:p1', 'blob:1')
    cache.set('1:p1', 'blob:1-new')
    expect(onEvict).toHaveBeenCalledWith('1:p1', 'blob:1')

    cache.set('1:p2', 'blob:2')
    cache.set('2:p1', 'blob:3')
    expect(cache.deleteByPrefix('1:')).toBe(2)
    expect(cache.size).toBe(1)
    expect(onEvict).toHaveBeenCalledWith('1:p1', 'blob:1-new')
    expect(onEvict).toHaveBeenCalledWith('1:p2', 'blob:2')

    cache.clear()
    expect(cache.size).toBe(0)
    expect(onEvict).toHaveBeenCalledWith('2:p1', 'blob:3')
  })

  it('keeps at most 40 items by default and revokes overflowed entries', () => {
    const evictedKeys: string[] = []
    const cache = new MediaLruCache<string>(40, key => evictedKeys.push(key))
    for (let i = 1; i <= 45; i++) {
      cache.set(`img-${i}`, `blob:${i}`)
    }
    expect(cache.size).toBe(40)
    expect(evictedKeys).toEqual(['img-1', 'img-2', 'img-3', 'img-4', 'img-5'])
  })
})

describe('computeMediaCrop (bbox -> viewport crop math)', () => {
  it('computes DPR-aware scale, canvas size, and negative offsets for a valid crop bbox', () => {
    const plan = computeMediaCrop({
      viewportWidth: 612,
      viewportHeight: 792,
      bbox: [100, 200, 400, 350],
      display: 'crop',
      targetCssWidth: 600,
      dpr: 2,
      paddingPt: 0,
    })

    // cropWidth = 300, cropHeight = 150, desired pixels = 1200 -> scale = 4
    expect(plan.effectiveDisplay).toBe('crop')
    expect(plan.cropX).toBe(100)
    expect(plan.cropY).toBe(200)
    expect(plan.cropWidth).toBe(300)
    expect(plan.cropHeight).toBe(150)
    expect(plan.scale).toBe(4)
    expect(plan.canvasWidth).toBe(1200)
    expect(plan.canvasHeight).toBe(600)
    expect(plan.offsetX).toBe(-400)
    expect(plan.offsetY).toBe(-800)
  })

  it('clamps out-of-bounds bbox + padding to the PDF page viewport', () => {
    const plan = computeMediaCrop({
      viewportWidth: 600,
      viewportHeight: 800,
      bbox: [-20, 10, 650, 810],
      display: 'crop',
      targetCssWidth: 300,
      dpr: 1,
      paddingPt: 10,
    })

    expect(plan.cropX).toBe(0)
    expect(plan.cropY).toBe(0)
    expect(plan.cropWidth).toBe(600)
    expect(plan.cropHeight).toBe(800)
    expect(plan.offsetX).toBe(-0)
    expect(plan.offsetY).toBe(-0)
  })

  it('falls back to full page mode when display is "page" or bbox is null/degenerate', () => {
    const fullPage = computeMediaCrop({
      viewportWidth: 600,
      viewportHeight: 800,
      bbox: null,
      display: 'page',
      targetCssWidth: 600,
      dpr: 1,
    })
    expect(fullPage.effectiveDisplay).toBe('page')
    expect(fullPage.cropWidth).toBe(600)
    expect(fullPage.cropHeight).toBe(800)
    expect(fullPage.canvasWidth).toBe(600)
    expect(fullPage.canvasHeight).toBe(800)

    const degenerate = computeMediaCrop({
      viewportWidth: 600,
      viewportHeight: 800,
      bbox: [100, 100, 101, 101],
      display: 'crop',
      targetCssWidth: 600,
      dpr: 1,
    })
    expect(degenerate.effectiveDisplay).toBe('page')
    expect(degenerate.cropWidth).toBe(600)
  })

  it('caps output canvas dimensions at maxCanvasPx', () => {
    const plan = computeMediaCrop({
      viewportWidth: 600,
      viewportHeight: 2400,
      bbox: [0, 0, 200, 2000],
      display: 'crop',
      targetCssWidth: 600,
      dpr: 2,
      maxCanvasPx: 2000,
    })
    expect(Math.max(plan.canvasWidth, plan.canvasHeight)).toBeLessThanOrEqual(2000)
  })
})

describe('provider.login event reducer', () => {
  const loginId = 'bade35c4-5b61-47d5-a7d5-c6f1f7651227'
  const ts1 = '2026-11-24T00:00:01.000Z'
  const ts2 = '2026-11-24T00:00:02.000Z'
  const ts3 = '2026-11-24T00:00:03.000Z'

  it('preserves early WS event if provider.login arrives before HTTP 202 registerLogin', () => {
    let state = initialLoginState
    state = reduceLoginEvent(
      state,
      {
        login_id: loginId,
        provider_id: 'openai-codex',
        state: 'open_url',
        url: 'https://auth.example.com/start',
      },
      ts1,
    )
    state = reduceRegisterLogin(state, 'openai-codex', loginId, ts2)

    expect(state.activeByProvider['openai-codex']).toBe(loginId)
    expect(state.sessions[loginId].state).toBe('open_url')
    expect(state.sessions[loginId].url).toBe('https://auth.example.com/start')
  })

  it('tracks open_url -> prompt -> waiting -> done transitions and clears transient fields on terminal states', () => {
    let state = reduceRegisterLogin(initialLoginState, 'openai-codex', loginId, ts1)
    expect(state.sessions[loginId].state).toBe('starting')

    state = reduceLoginEvent(
      state,
      {
        login_id: loginId,
        provider_id: 'openai-codex',
        state: 'device_code',
        url: 'https://auth.example.com/device',
        user_code: 'ABCD-1234',
      },
      ts1,
    )
    expect(state.sessions[loginId].userCode).toBe('ABCD-1234')

    state = reduceLoginEvent(
      state,
      {
        login_id: loginId,
        provider_id: 'openai-codex',
        state: 'prompt',
        prompt_type: 'select',
        message: '로그인 방식을 선택하세요',
        options: [{ id: 'browser', label: 'Browser login' }],
      },
      ts2,
    )
    expect(state.sessions[loginId].promptType).toBe('select')
    expect(state.sessions[loginId].options).toHaveLength(1)
    expect(state.sessions[loginId].lastUrl).toBe('https://auth.example.com/device')

    state = reduceLoginEvent(
      state,
      {
        login_id: loginId,
        provider_id: 'openai-codex',
        state: 'waiting',
        message: '콜백 대기 중',
      },
      ts2,
    )
    expect(state.sessions[loginId].options).toBeUndefined()
    expect(state.sessions[loginId].lastUrl).toBe('https://auth.example.com/device')

    state = reduceLoginEvent(
      state,
      {
        login_id: loginId,
        provider_id: 'openai-codex',
        state: 'done',
      },
      ts3,
    )
    expect(state.sessions[loginId].state).toBe('done')
    expect(state.sessions[loginId].url).toBeUndefined()
    expect(state.sessions[loginId].userCode).toBeUndefined()

    state = reduceDismissLogin(state, 'openai-codex')
    expect(state.activeByProvider['openai-codex']).toBeUndefined()
    expect(state.sessions[loginId]).toBeUndefined()
  })
})
