import { expect, test } from 'vitest'
import type { NoteEntry } from '@xpaper/shared'
import { notesMarkdown } from '../src/lib/notesMarkdown'
import { bibliography } from '../src/lib/bibliography'
import { readCsl } from '@xpaper/shared'

test('groups excerpts by paper and keeps the source, bibliography, print/PDF pages, and bookmark URL', () => {
  const note: NoteEntry = {
    key: '3', kind: 'reply', text: '비교군을 확인 #방법', tags: ['방법'], created_at: '2026-12-01T00:00:00Z',
    paper: { id: 1, title: '읽던 논문', authors: ['Kim', 'Lee'], year: 2025, venue: 'Journal', doi: '10.1/test', arxiv_id: '2510.12345' },
    quote: '원문 첫 줄\n둘째 줄', seq: 17, page: 4, page_label: 'ii', post_id: 9, source_post_id: 123,
    paragraph: { first_seq: 17, last_seq: 18, post_count: 2, text: '원문 첫 줄\n둘째 줄. 문단 뒷부분.' },
  }
  const highlight: NoteEntry = { ...note, key: '5', kind: 'highlight', text: '', seq: null, post_id: null, source_post_id: null, paragraph: undefined,
    liked_reply: { author_type: 'agent', text: '분석 결과' } }
  const output = notesMarkdown([note, highlight], 'http://127.0.0.1:8787', true)
  expect(output.match(/## 읽던 논문/g)).toHaveLength(1)
  expect(output).toContain('Kim, Lee · 2025 · Journal · DOI 10.1/test · arXiv 2510.12345')
  expect(output).toContain('[#17 · 인쇄 ii쪽 · PDF p.4](http://127.0.0.1:8787/posts/123)')
  expect(output).toContain('> 원문 첫 줄\n> 둘째 줄')
  expect(output).toContain('비교군을 확인 #방법')
  expect(output).toContain('같은 문단 (#17–#18)')
  expect(output).toContain('PDF p.4 · 원문 위치 미확인')
  expect(output).toContain('에이전트 답글\n\n> 분석 결과')
  expect(notesMarkdown([note], '', false)).not.toContain('문단 뒷부분')
  const next: NoteEntry = { ...note, key: '7', seq: 18, source_post_id: 124, quote: '문단 뒷부분.' }
  const combined = notesMarkdown([highlight, next, note], '', true)
  expect(combined.match(/같은 문단 \(#17–#18\)/g)).toHaveLength(1)
  expect(combined.indexOf('[#17')).toBeLessThan(combined.indexOf('[#18'))
  expect(combined.indexOf('[#18')).toBeLessThan(combined.indexOf('원문 위치 미확인'))
  const source = { pdf_sha256: 'a'.repeat(64), pdf_available: true, location: 'linked' as const, revision: 2 }
  const other: NoteEntry = { ...next, paper: { ...note.paper, id: 2, title: '다른 판본' }, provenance: {
    ...source, pdf_sha256: 'b'.repeat(64), pdf_available: false, location: 'unconfirmed',
  }, cut_before: true }
  const flat = notesMarkdown([other, { ...note, provenance: source }], '', true, {
    topic: '근거 비교', missing: 1, exportedAt: new Date('2026-12-02T00:00:00Z'),
  })
  expect(flat.indexOf('## 다른 판본')).toBeLessThan(flat.indexOf('## 읽던 논문'))
  expect(flat.match(/같은 문단 \(#17–#18\)/g)).toHaveLength(2)
  expect(flat).toContain('제외한 발췌 1개')
  expect(flat).toContain('b'.repeat(64))
  expect(flat).toContain('원문 위치 미확인')
  expect(flat).not.toContain('/posts/124')
  expect(flat).toContain('> … 문단 뒷부분.')
  const withKey = { ...note, paper: { ...note.paper, citekey: 'kim2025', authors: ['홍남희', 'Kim'] } }
  expect(notesMarkdown([withKey], '', false, { pandoc: true })).toContain('[@kim2025, p. ii]')
  expect(bibliography([withKey.paper, withKey.paper], 'bib').match(/@article\{kim2025/gu)).toHaveLength(1)
  expect(readCsl(bibliography([withKey.paper], 'json'))[0]).toMatchObject({ authors: '홍남희, Kim', year: '2025', doi: '10.1/test' })
})

test('uses the physical PDF range when the reviewed print labels cross numbering schemes', () => {
  const note: NoteEntry = {
    key: '3', kind: 'highlight', text: '', tags: [], created_at: '2026-12-01T00:00:00Z',
    paper: { id: 1, title: '합본', authors: [], year: null, citekey: 'compilation' },
    quote: '발췌', seq: 1, page: 1, page_label: 'iv', post_id: 1,
    citation_review: { quote: '대조한 문구', end_page: 3, end_label: '2', checked_at: '2026-12-01T00:00:00Z', printed_range: null },
  }
  const output = notesMarkdown([note], '', false, { pandoc: true })
  expect(output).toContain('PDF pp.1–3')
  expect(output).toContain('[@compilation]')
  expect(output).not.toContain('iv–2')
  expect(output).toContain('> 대조한 문구')
  note.page_label = '93'
  note.citation_review = { ...note.citation_review!, end_label: '95', printed_range: '93–95' }
  expect(notesMarkdown([note], '', false, { pandoc: true })).toContain('[@compilation, pp. 93–95]')
})
