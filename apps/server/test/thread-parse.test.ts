import { expect, test } from 'vitest'
import { charLen } from '@xpaper/shared'
import { parseThread } from '../src/agents/adapters.ts'
import { checkReplyEvidence } from '../src/agents/evidence.ts'
import { mentionSystemPrompt, threadSystemPrompt } from '../src/agents/prompts.ts'

const valid = (seq: number) => seq >= 1 && seq <= 100

test('accepts a thread wrapped in reasoning, prose and code fences', () => {
  const text = '<think>let me plan [not json]</think>Here is the thread:\n```json\n' +
    JSON.stringify([{ text: '첫 글', quotes: [3] }, { text: '둘째 글', quotes: ['#4'] }, { content: '셋째 글', seq: 5 }]) + '\n```\nDone.'
  expect(parseThread(text, 200, valid)).toEqual([
    { text: '첫 글', quotes: [3] }, { text: '둘째 글', quotes: [4] }, { text: '셋째 글', quotes: [5] },
  ])
})

test('re-cuts over-long posts and fills missing or invalid quotes from neighbours or the fallback', () => {
  const long = 'This sentence is fine. '.repeat(20)
  const posts = parseThread(JSON.stringify([{ text: long, quotes: [999] }, { text: 'b', quotes: [7] }, 'plain string post']), 120, valid, 2)
  expect(posts[0].text.length).toBeLessThanOrEqual(120)
  expect(posts[0].text.endsWith('…')).toBe(true)
  expect(posts.map(post => post.quotes)).toEqual([[7], [7], [7]])
  expect(posts.map(post => post.issue)).toEqual(['invalid', undefined, 'missing'])
  expect(parseThread(JSON.stringify(['a', 'b', 'c']), 120, valid, 2).map(post => post.quotes)).toEqual([[2], [2], [2]])
})

test('verifies mention citations against the supplied post and page and flags incomplete or fabricated evidence', () => {
  const seen = new Map<number, number | null>([[7, 3], [9, null]])
  expect(checkReplyEvidence('근거 [#7, p.3], [#9]', seen)).toEqual({
    evidence_status: 'valid', evidence: [{ seq: 7, page: 3 }, { seq: 9, page: null }],
  })
  for (const text of ['[#7, p.4]', '[#77, p.3]', '[#7]']) expect(checkReplyEvidence(text, seen).evidence_status).toBe('invalid')
  expect(checkReplyEvidence('자료가 부족합니다. https://example.org/#7', seen).evidence_status).toBe('missing')
})

test('generated citation lists only accept the pages and cards supplied to the model', () => {
  for (let seq = 1; seq <= 120; seq++) {
    const page = 1 + seq % 17
    const seen = new Map([[seq, page], [seq + 1, page]])
    for (const suffix of [`p.${page}`, `${page}쪽`]) {
      const valid = checkReplyEvidence(`[#${seq}, #${seq + 1}, ${suffix}]`, seen)
      expect(valid).toEqual({ evidence_status: 'valid', evidence: [{ seq, page }, { seq: seq + 1, page }] })
    }
    expect(checkReplyEvidence(`[#${seq}, p.${page + 1}]`, seen).evidence_status).toBe('invalid')
    expect(checkReplyEvidence(`[#${seq + 2}, p.${page}]`, seen).evidence_status).toBe('invalid')
    expect(checkReplyEvidence(`https://example.test/article#${seq}`, seen).evidence_status).toBe('missing')
  }
})

test('generated thread outputs stay within the cap and reject unusable fallback evidence', () => {
  for (let cap = 20; cap <= 280; cap += 5) {
    const text = '연구에서 비교한 결과를 설명합니다. 👩🏽‍🔬 '.repeat(cap)
    const input = JSON.stringify([{ text, quote: '#1' }, { content: text, quotes: [2, 3] }, text])
    const result = parseThread(`\`\`\`json\n${input}\n\`\`\``, cap, seq => seq <= 2, 1)
    expect(result).toHaveLength(3)
    expect(result.map(post => post.quotes)).toEqual([[1], [2], [2]])
    expect(result.every(post => charLen(post.text) <= cap)).toBe(true)
    expect(result[1].issue).toBe('invalid')
    expect(() => parseThread(JSON.stringify(['하나', '둘', '셋']), cap, seq => seq === 1, 2)).toThrow(/원문 인용/u)
  }
})

test('rejects output without at least three usable posts', () => {
  expect(() => parseThread('no json here', 120, valid, 1)).toThrow()
  expect(() => parseThread('[{"text":"only one","quotes":[1]}]', 120, valid, 1)).toThrow()
})

test('shares page suffixes across grouped citations and separates Korean hashtags from sources', () => {
  const seen = new Map([[7, 3], [8, 3]])
  for (const suffix of ['3쪽', 'p.3']) {
    expect(checkReplyEvidence(`근거 [#7, #8, ${suffix}] #2025년`, seen)).toEqual({
      evidence_status: 'valid', evidence: [{ seq: 7, page: 3 }, { seq: 8, page: 3 }],
    })
    expect(checkReplyEvidence(`원문 #7 (${suffix})`, seen).evidence_status).toBe('valid')
  }
  expect(checkReplyEvidence('#7, 3쪽', seen).evidence_status).toBe('valid')
  expect(checkReplyEvidence('#7, p.3 #1차 #2025년', seen).evidence_status).toBe('valid')
  expect(checkReplyEvidence('[#7] [#8, p.8] [#9, 1쪽]', seen).evidence_issues).toEqual([
    'missing_page', 'wrong_page', 'unseen_seq',
  ])
})

test('thread prompt states 100~140 chars with a ~120-char Korean example and mention prompt matches max_output_tokens', () => {
  const threadPrompt = threadSystemPrompt(200)
  expect(threadPrompt).toContain('각 게시물은 100~140자')
  const match = threadPrompt.match(/\{"text":"([^"]+)","quotes":\[1,4\]\}/u)
  expect(match).not.toBeNull()
  const exampleLen = charLen(match![1])
  expect(exampleLen).toBeGreaterThanOrEqual(110)
  expect(exampleLen).toBeLessThanOrEqual(130)
  // The budget is always stated so a reply ends before the token cap instead of mid-sentence.
  expect(mentionSystemPrompt(1024)).toContain('610자 이내')
  expect(mentionSystemPrompt(2048)).toContain('1230자 이내')
  expect(mentionSystemPrompt(512)).toContain('310자 이내')
  expect(mentionSystemPrompt(100)).toContain('120자 이내')
})
