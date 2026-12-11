import { test, expect } from 'vitest'
import { charLen } from '@xpaper/shared'
import { pack, shred, type Block } from '../src/index.ts'

function input(text: string, y: number, size = 10): Block {
  const bbox: Block['bbox'] = [40, y, 410, y + size]
  return { page: 1, bbox, kind: 'text', lines: [{ bbox, spans: [{ text, size, bbox,
    fontName: null, math: false, bold: size > 10, italic: false, mono: false }] }] }
}
test('normalizes Hangul, ligatures, emoji and preserves source offsets and citations', () => {
  const paragraph = '이 연구에서는 👩‍🔬 모델을 시험함. 결과는 3.14이며 (Kim et al., 2020) 및 [1,3–5]에서 비교한다.'
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {},
    blocks: [
      input('Abstract', 100, 12), input(paragraph, 120), input('References', 250, 12),
      input('[1] Vaswani et al. 2017.', 265), input('Kim, S. (2020). ﬁndings.', 280),
      input('Appendix', 480, 12), input('Details of the experiment.', 500),
    ] })
  expect(result.abstract).toContain('이 연구')
  expect(result.sections.at(-1)?.kind).toBe('appendix')
  expect(result.refs.map(ref => ref.label)).toEqual(['1', 'Kim 2020'])
  expect(result.posts.flatMap(post => post.meta.citations.map(citation => citation.label))).toEqual(['1', '3', '4', '5', 'Kim 2020'])
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})
test('makes progress on unbroken text and only overflows protected text', () => {
  const citation = '[1,3–5]'
  const math = '$' + 'x'.repeat(320) + '$'
  const text = '가'.repeat(550) + citation + ' ' + math + ' (unclosed ' + '👩‍🔬'.repeat(280)
  const pieces = pack(text)
  const values = pieces.map(piece => text.slice(piece.start, piece.end))
  expect(values.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  expect(values.some(value => value.includes(citation))).toBe(true)
  expect(pieces.filter(piece => piece.overflow).map(piece => text.slice(piece.start, piece.end))).toEqual([math])
  expect(values.filter(value => value !== math).every(value => charLen(value) <= 200)).toBe(true)
})

test('generated paragraphs keep grapheme boundaries, protected spans and every non-space character', () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const alphabet = ['선행 연구에서 확인했다. ', 'New data was collected; ', ' $x+y=12$ ', ' https://example.test/a.x ',
    ' 👩🏽‍🔬 ', ' e\u0301 ', ' \u0301a ', ' \r\n ', ' [1, 3–5] ', '가'.repeat(58), ' α—β ']
  let state = 0x67c943
  const next = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % limit
  }
  for (let trial = 0; trial < 250; trial++) {
    const text = ' \u0301a ' + Array.from({ length: 1 + next(34) }, () => alphabet[next(alphabet.length)]).join('')
    const min = 1 + next(20), target = min + 20 + next(35), keep_max = target + next(35), hard_max = keep_max + next(28)
    const parts = pack(text, { min, target, keep_max, hard_max })
    const boundaries = new Set([...segmenter.segment(text)].map(segment => segment.index).concat(text.length))
    const protectedMatches = [...text.matchAll(/\$[^$]+\$|https?:\/\/[^\s]+|\[1, 3–5\]/gu)]
    let previous = 0
    for (const { start, end, overflow } of parts) {
      expect(start >= previous && end > start && end <= text.length, `trial ${trial}`).toBe(true)
      expect(boundaries.has(start) && boundaries.has(end), `trial ${trial}: ${start}–${end}`).toBe(true)
      for (const match of protectedMatches) {
        const includes = (offset: number) => match.index < offset && offset < match.index + match[0].length
        expect(includes(start) || includes(end)).toBe(false)
      }
      expect(overflow).toBe([...segmenter.segment(text.slice(start, end))].length > hard_max)
      previous = end
    }
    expect(parts.map(({ start, end }) => text.slice(start, end)).join('').replace(/\s/gu, '')).toBe(text.replace(/\s/gu, ''))
    for (const value of [text, text.replace(/[^\x20-\x7e가-힣]/gu, ''), '가\r\n나']) {
      const normalized = value.normalize('NFC').replace(/\s+/gu, ' ').trim()
      expect(charLen(value)).toBe([...segmenter.segment(normalized)].length)
    }
  }
})

test('generated PDF blocks preserve contiguous cards, source slices and one entry per reference line', () => {
  for (let count = 2; count <= 22; count++) {
    const refLines = Array.from({ length: count }, (_, i) => input(`[${i + 1}] Author. Entry ${i + 1}.`, 400 + i * 12))
    for (const heading of ['References', '참고문헌 (References)']) {
      const body = ['영문과 한글이 함께 있는 자료를 분석했다.', 'This study gives the experimental conditions and conclusions.',
        '문장 안에 있는 ﬁ ligatures와 통제 문자를 확인했다.']
      const blocks = [input('Abstract', 65, 12), ...body.flatMap((value, i) => [
        input(i % 2 ? '\u0002\ufffd' : '  ', 85 + i * 36), input(value.replace(/ /gu, ' \u0000'), 100 + i * 36),
      ]), input(heading, 380, 12), { ...refLines[0], lines: refLines.flatMap(block => block.lines) }]
      const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks })
      expect(result.refs.map(item => item.label)).toEqual(Array.from({ length: count }, (_, i) => String(i + 1)))
      expect(result.posts.map(post => post.seq)).toEqual(Array.from({ length: result.posts.length }, (_, i) => i + 1))
      for (const post of result.posts) {
        expect(post.text.trim()).not.toBe('')
        expect(post.text).not.toMatch(/[\u0000-\u0009\ufffdﬁ]/u)
        expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
        const section = result.sections[post.section]
        expect(post.seq >= section.first_seq && post.seq <= section.last_seq).toBe(true)
      }
    }
  }
})
test('joins a paragraph split across a column or page break and keeps per-piece sources', () => {
  const left = input('Deep networks have been largely improved by normalized initialization and intermediate normalization layers', 120)
  const right = { ...input('[16], which enable networks with tens of layers to start converging for stochastic gradient descent.', 60), page: 2 }
  const separate = input('Another paragraph starts here with a capital letter and stands alone.', 90)
  const result = shred({ pageCount: 2, pages: [{ width: 600, height: 800 }, { width: 600, height: 800 }], info: {},
    blocks: [input('1. Introduction', 100, 12), left, right, { ...separate, page: 2 }] })
  const body = result.posts.filter(post => post.kind === 'text')
  expect(body.slice(0, -1).map(post => post.text).join(' ')).toContain('normalization layers [16], which enable')
  expect(new Set(body.slice(0, -1).map(post => post.thread)).size).toBe(1)
  expect(body.at(-1)!.thread).not.toBe(body[0].thread)
  expect(body.some(post => post.source.page === 2)).toBe(true)
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})
test('does not join a block that ends a sentence', async () => {
  const { continuesParagraph } = await import('../src/index.ts')
  expect(continuesParagraph('This ends here.', 'lowercase start')).toBe(false)
  expect(continuesParagraph('start converging, a', 'degradation problem has been exposed')).toBe(true)
  expect(continuesParagraph('그 결과 성능이', '크게 향상되었다.')).toBe(true)
})

test('keeps a wrapped citation year and the final phrase of its sentence together', () => {
  const { posts } = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('Previous methods (Cai et al.,', 240),
    input('2026) still retain full-length token states without', 252),
    input('sequence compression.', 264),
  ] })
  expect(posts).toHaveLength(1)
  expect(posts[0]).toMatchObject({ kind: 'text', text: 'Previous methods (Cai et al., 2026) still retain full-length token states without sequence compression.' })
})

test('keeps a floating algorithm separate from prose continued by a formula', () => {
  const secondPage = (value: string, y: number) => ({ ...input(value, y), page: 2 })
  const { posts } = shred({ pageCount: 2, pages: Array(2).fill({ width: 600, height: 800 }), info: {}, blocks: [
    input('We define the set of relevant states', 680),
    secondPage('Algorithm 1 Computing the score', 62),
    secondPage('1: Initialize the state', 76),
    secondPage('2: return the state', 90),
    secondPage('m ∈ G:', 132),
    secondPage('The resulting loss is shown below.', 155),
  ] })
  expect(posts.map(p => p.kind)).toEqual(['text', 'code', 'text'])
  expect(posts[0].text).toBe('We define the set of relevant states m ∈ G:')
  expect(posts[1].text).toContain('2: return the state')
})

test('joins a short wrapped list ending and leaves subsequent prose independent', () => {
  const { posts } = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('• Represent the sequence without', 230),
    input('lossy compression.', 242),
    input('Following paragraphs explain the details.', 266),
  ] })
  expect(posts.map(p => [p.kind, p.text])).toEqual([
    ['list', '• Represent the sequence without lossy compression.'],
    ['text', 'Following paragraphs explain the details.'],
  ])
})
test('preserves decimals and English abbreviations when packing', () => {
  const text = 'Fig. 3 contains a constant equal to 3.14 and was adapted by J. Smith et al. in an early experiment. The next sentence stands independently.'
  const parts = pack(text, { target: 65, min: 20, keep_max: 130, hard_max: 170 })
  expect(parts.map(part => text.slice(part.start, part.end))).toEqual([text.split(' The next')[0], 'The next sentence stands independently.'])
})


test('filters isolated measurements before heading detection and preserves quantitative prose', () => {
  const labels = ['144.0 G', '1.05 GB', '×4.5', '60.07', '0', 'GB', '25.0 M', '4 KiB']
  const sentence = 'Using 1.05 GB reduced memory by 25%.'
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    ...labels.map((value, index) => input(value, 230 + index * 12, 12)), input(sentence, 420),
  ] })
  expect(result.posts.map(post => post.text)).toEqual([sentence])
})

test('never emits empty or whitespace-only posts and keeps seq contiguous', () => {
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('First valid paragraph with enough prose to stay.', 100),
    input('', 120),
    input('   \t\n  ', 140),
    { page: 1, bbox: [40, 160, 200, 170], kind: 'media', lines: [], media: {
      type: 'figure', label: null, caption: '   ', alt_text: '', page: 1, bbox: null, display: 'page',
    } },
    input('Second valid paragraph after skipped empty blocks.', 180),
  ] })
  expect(result.posts.every(post => post.text.trim().length > 0)).toBe(true)
  expect(result.posts.map(post => post.seq)).toEqual([1, 2])
  expect(result.posts.map(post => post.text)).toEqual([
    'First valid paragraph with enough prose to stay.',
    'Second valid paragraph after skipped empty blocks.',
  ])
})

test('strips control characters (except newline) and replacement characters during normalization', () => {
  const monoBlock: Block = {
    page: 1, bbox: [40, 200, 300, 224], kind: 'text',
    lines: [
      { bbox: [40, 200, 300, 210], spans: [{ text: 'line1\u0002ok', size: 10, bbox: [40, 200, 300, 210], fontName: null, bold: false, italic: false, mono: true, math: false }] },
      { bbox: [40, 214, 300, 224], spans: [{ text: 'line2\ufffdend', size: 10, bbox: [40, 214, 300, 224], fontName: null, bold: false, italic: false, mono: true, math: false }] },
    ],
  }
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('Alpha\u0000beta\u0002 gamma\u001f\ufffd delta.', 100),
    input('\u0002\u0000\ufffd', 140),
    monoBlock,
  ] })
  expect(result.posts.map(post => post.text)).toEqual(['Alphabeta gamma delta.', 'line1ok\nline2end'])
  expect(result.posts.map(post => post.seq)).toEqual([1, 2])
})

test('merges bold run-in headings into the following paragraph instead of emitting them alone', () => {
  const boldLabel = (text: string, y: number): Block => ({
    page: 1, bbox: [40, y, 180, y + 10], kind: 'text',
    lines: [{ bbox: [40, y, 180, y + 10], spans: [{
      text, size: 10, bbox: [40, y, 180, y + 10], fontName: null, bold: true, italic: false, mono: false, math: false,
    }] }],
  })
  const longSentence = 'Consider an autoregressive language model with hidden dimension D processing an input stream across long contexts, where memory compression must preserve relevant historical signals without exceeding a strict active token budget.'
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    boldLabel('Problem Setup.', 100),
    input(longSentence, 114),
    input('Baselines. ' + longSentence, 200),
  ] })
  expect(result.posts.every(post => post.text !== 'Problem Setup.' && post.text !== 'Baselines.')).toBe(true)
  expect(result.posts[0].text.startsWith('Problem Setup. Consider an')).toBe(true)
  expect(result.posts.some(post => post.text.startsWith('Baselines. Consider an'))).toBe(true)
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})

test('absorbs short math fragments into preceding prose and joins Algorithm regions into one code post', () => {
  const mathBlock = (text: string, y: number): Block => ({
    page: 1, bbox: [40, y, 160, y + 10], kind: 'text',
    lines: [{ bbox: [40, y, 160, y + 10], spans: [{
      text, size: 10, bbox: [40, y, 160, y + 10], fontName: null, bold: false, italic: false, mono: false, math: true,
    }] }],
  })
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('All token-level key-value caches across all L layers are retained:', 100),
    input('oL', 114),
    input('=1 ∈ RL×N×2D, l', 128),
    input('≥ H(yt|xt,Mt)', 142),
    mathBlock('i longt', 156),
    input('', 166),
    input('', 174),
    input('While retaining fine-grained details, the cache footprint grows linearly.', 190),
    input('Algorithm 1 Continual Inference', 240),
    input('Input: historical context x', 252),
    input('Output: response y', 264),
    input('for each chunk i do', 276),
    input('Update Gshortt', 288),
    input('end for', 300),
    input('After the algorithm finishes, normal prose resumes cleanly.', 340),
  ] })
  const texts = result.posts.filter(post => post.kind === 'text')
  expect(texts.some(post => post.text.includes('oL') && post.text.includes('≥ H(yt|xt,Mt)'))).toBe(true)
  expect(result.posts.every(post => !['oL', '=1 ∈ RL×N×2D, l', '≥ H(yt|xt,Mt)', 'i longt', '', ''].includes(post.text))).toBe(true)
  const codes = result.posts.filter(post => post.kind === 'code')
  expect(codes).toHaveLength(1)
  expect(codes[0].text).toContain('Algorithm 1 Continual Inference')
  expect(codes[0].text).toContain('Update Gshortt')
  expect(codes[0].text).toContain('end for')
  expect(texts.at(-1)?.text).toBe('After the algorithm finishes, normal prose resumes cleanly.')
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})

test('groups consecutive short Label: {placeholder} template lines into one code post', () => {
  const result = shred({ pageCount: 1, pages: [{ width: 600, height: 800 }], info: {}, blocks: [
    input('Please answer yes if the response contains the correct answer.', 100),
    input('Question: {question}', 120),
    input('Correct Answer: {answer}', 136),
    input('Model Response: {response}', 152),
    input('Is the model response correct? Answer yes or no only.', 172),
  ] })
  const codes = result.posts.filter(post => post.kind === 'code')
  expect(codes).toHaveLength(1)
  expect(codes[0].text).toBe('Question: {question}\nCorrect Answer: {answer}\nModel Response: {response}')
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})

const hwp = (text: string, y: number, font = 'BBMKBI+NotoSansKR', size = 10, bold = false): Block => {
  const bbox: Block['bbox'] = [57, y, 363, y + size]
  return { page: 1, bbox, kind: 'text', lines: [{ bbox, spans: [{ text, size, bbox, fontName: font, math: false, bold, italic: false, mono: false }] }] }
}
const lines = (rows: string[], y: number, x = 57): Block => {
  const all = rows.map((text, index) => {
    const bbox: Block['bbox'] = [x, y + index * 16.5, 363, y + index * 16.5 + 10]
    return { bbox, spans: [{ text, size: 10, bbox, fontName: 'Body', math: false, bold: false, italic: false, mono: false }] }
  })
  return { page: 1, bbox: [x, y, 363, y + rows.length * 16.5], kind: 'text', lines: all }
}

test('repairs a heading font that maps the space glyph to a CJK ideograph (HWP exports)', () => {
  const heading = '2) 원격埠제어와埠역외埠정치경제埠시스템埠'
  const body = '이埠연구는埠생성형埠인공지능埠시대埠기술매개埠젠더폭력을埠분석한다. 리(理)와埠기(氣)를埠구분한다.'
  const result = shred({ pageCount: 1, pages: [{ width: 420, height: 600 }], info: {}, blocks: [
    hwp(heading, 100, 'BBMJPI+NotoSansKR,Bold', 11, true), hwp(body, 130),
  ] })
  const texts = result.posts.map(post => post.text).join('\n')
  expect(texts).not.toContain('埠')
  expect(texts).toContain('2) 원격 제어와 역외 정치경제 시스템')
  expect(texts).toContain('리(理)와 기(氣)를')
})

test('joins Korean line breaks inside words but keeps spaces between words, using words seen inside lines', () => {
  const result = shred({ pageCount: 1, pages: [{ width: 420, height: 600 }], info: {}, blocks: [lines([
    '트럼프 정부는 행정명령을 내리고 머스크를 수장에 앉혔는데, 머스크는 연방 정부의 슬',
    '림화를 목표로 정부 직원의 대량 해고를 추진하는 급진적인 정책으로 미국 사회의 테슬라',
    '의 영향력이 커졌고 슬림화를 위한 조치는 사회의 반발과 미국 사회의 혼란을 불렀고 별',
    '도의 정책이 아니라 이데올로기로 확산하는 흐름이며 지배 이데올로기로 해석되는 흐름이며',
    '확산하는 흐름으로 이해할 수 있다. 수 있다는 점에서 흐름으로 이해된다.',
  ], 100)] })
  const text = result.posts.map(post => post.text).join(' ')
  expect(text).toContain('정부의 슬림화를')
  expect(text).toContain('테슬라의 영향력이')
  expect(text).toContain('별도의 정책이')
  expect(text).toContain('흐름이며 확산하는')
})

test('keeps every space when a Korean document only breaks lines between words', () => {
  const result = shred({ pageCount: 1, pages: [{ width: 420, height: 600 }], info: {}, blocks: [lines(
    Array.from({ length: 12 }, (_, index) => '연구자는 논문을 읽고 필요한 부분을 발췌하여 정리한 다음 후속 연구를 ' + (index % 2 ? '설계한다' : '계획한다')),
    100)] })
  expect(result.posts.map(post => post.text).join(' ')).not.toMatch(/설계한다연구자는|계획한다연구자는/u)
})

test('reads Korean reference lists, quoted numbered headings, bold 1) subheadings and replaces a file-name title', () => {
  const result = shred({ pageCount: 1, pages: [{ width: 420, height: 600 }],
    info: { title: '<342DBEF0B7D0C1A4BAB8BFACB1B82D3632B1C733C8A32DC8ABB3B2C8F12D32303235303830352E687770>', author: 'USER' },
    blocks: [
      hwp('AI 제국의 폐쇄적 피드백 루프와 기계 신부의 귀환', 60, 'Bold', 14, true),
      hwp('3. ‘기계 신부’의 귀환: 기계-여성 혹은 여성-기계와 노예화', 100, 'Bold', 12, true),
      hwp('1) 조립라인을 통과한 ‘사랑의 여신’과 전시되는 신체', 120, 'Bold', 11, true),
      hwp('본문은 원문의 인용(홍남희, 2025)과 함께 기계 신부의 개념을 검토한다.', 140, 'Body'),
      hwp('1) 이 글에서 제시하는 젠더 인프라는 작은 각주이다.', 160, 'Body', 8),
      hwp('참고문헌(References)', 200, 'Bold', 12, true),
      hwp('홍남희 (2025). AI 제국의 폐쇄적 피드백 루프. <언론정보연구>, 62권 3호, 93-138.', 220, 'Body'),
      hwp('da Silva, J., & Sherman, N. (2025, 1, 23). Tech giants are putting money into AI. BBC.', 240, 'Body'),
    ] })
  expect(result.title).toBe('AI 제국의 폐쇄적 피드백 루프와 기계 신부의 귀환')
  expect(result.authors).toEqual([])
  const headings = result.posts.filter(post => post.kind === 'heading').map(post => post.text)
  expect(headings).toContain('3. ‘기계 신부’의 귀환: 기계-여성 혹은 여성-기계와 노예화')
  expect(headings).toContain('1) 조립라인을 통과한 ‘사랑의 여신’과 전시되는 신체')
  expect(headings).not.toContain('1) 이 글에서 제시하는 젠더 인프라는 작은 각주이다.')
  expect(result.sections.find(section => section.title.startsWith('1) 조립라인'))?.level).toBe(2)
  expect(result.refs.map(ref => ref.label)).toEqual(['홍남희 2025', 'da Silva 2025'])
  expect(result.posts.find(post => post.text.startsWith('본문은'))?.meta.citations.map(citation => citation.label)).toEqual(['홍남희 2025'])
})
