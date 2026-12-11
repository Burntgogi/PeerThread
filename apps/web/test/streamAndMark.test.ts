import { describe, expect, it } from 'vitest'
import { fixtureJob } from '@xpaper/shared'
import {
  reduceBeginSync,
  reduceJobSnapshot,
  reduceMarkTerminal,
  reduceStreamDelta,
  type StreamMap,
} from '../src/lib/streamStore.ts'
import { parseSafeMarkSnippet } from '../src/lib/safeMark.ts'

describe('stream-replay reducer', () => {
  it('appends contiguous live deltas and ignores duplicates', () => {
    let state: StreamMap = {}
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 1, text: '안' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 2, text: '녕' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 2, text: '중복' })

    expect(state[44].text).toBe('안녕')
    expect(state[44].lastSeqNo).toBe(2)
    expect(state[44].needsRefetch).toBe(false)
  })

  it('detects seq_no gap in live mode and flags needsRefetch while buffering', () => {
    let state: StreamMap = {}
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 1, text: 'A' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 4, text: 'D' })

    expect(state[44].text).toBe('A')
    expect(state[44].buffering).toBe(true)
    expect(state[44].needsRefetch).toBe(true)
    expect(state[44].buffer).toEqual([{ seq_no: 4, text: 'D' }])
  })

  it('replays reconnect flow: subscribe -> buffer -> GET snapshot replace -> apply contiguous seq_no > last_seq_no', () => {
    let state: StreamMap = {}
    state = reduceBeginSync(state, 44, 5, 1)
    // Deltas arrive while GET /api/jobs/5 is in flight (out of order + overlapping seq_no 1)
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 3, text: '정의입니다.' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 1, text: '구형' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 2, text: '이 ' })

    // Snapshot has partial_text='문맥상 ' at last_seq_no=1
    state = reduceJobSnapshot(state, { ...fixtureJob, partial_text: '문맥상 ', last_seq_no: 1 })

    expect(state[44].text).toBe('문맥상 이 정의입니다.')
    expect(state[44].lastSeqNo).toBe(3)
    expect(state[44].buffering).toBe(false)
    expect(state[44].needsRefetch).toBe(false)
    expect(state[44].buffer).toEqual([])
  })

  it('requests refetch if a gap persists after applying snapshot', () => {
    let state: StreamMap = {}
    state = reduceBeginSync(state, 44, 5, 1)
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 2, text: 'B' })
    state = reduceStreamDelta(state, { job_id: 5, post_id: 44, revision: 1, seq_no: 5, text: 'E' })

    state = reduceJobSnapshot(state, { ...fixtureJob, partial_text: 'A', last_seq_no: 1 })

    expect(state[44].text).toBe('AB')
    expect(state[44].lastSeqNo).toBe(2)
    expect(state[44].needsRefetch).toBe(true)
    expect(state[44].buffering).toBe(true)
    expect(state[44].buffer).toEqual([{ seq_no: 5, text: 'E' }])
  })

  it('discards stale GET snapshot if terminal event already arrived', () => {
    let state: StreamMap = {}
    state = reduceBeginSync(state, 44, 5, 1)
    state = reduceMarkTerminal(state, 44, 5)
    state = reduceJobSnapshot(state, { ...fixtureJob, status: 'running', partial_text: '지연 스냅숏', last_seq_no: 2 })

    expect(state[44].terminal).toBe(true)
    expect(state[44].text).toBe('')
  })
})

describe('safe <mark> snippet parser', () => {
  it('renders only <mark> tags as marked segments and keeps other HTML literal', () => {
    const raw = 'An <mark>attention</mark> <script>alert(1)</script> &lt;b&gt;bold&lt;/b&gt; <mark>layer</mark>'
    const segments = parseSafeMarkSnippet(raw)

    expect(segments).toEqual([
      { text: 'An ', marked: false },
      { text: 'attention', marked: true },
      { text: ' <script>alert(1)</script> <b>bold</b> ', marked: false },
      { text: 'layer', marked: true },
    ])
  })

  it('decodes standard HTML entities safely inside and outside mark tags', () => {
    const raw = '&quot;Q&amp;K&quot; &lt; <mark>x&#39;s</mark>'
    expect(parseSafeMarkSnippet(raw)).toEqual([
      { text: '"Q&K" < ', marked: false },
      { text: "x's", marked: true },
    ])
  })

  it('returns empty array for empty input', () => {
    expect(parseSafeMarkSnippet('')).toEqual([])
  })
})
