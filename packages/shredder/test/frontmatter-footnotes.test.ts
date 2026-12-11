import { expect, test } from 'vitest'
import { sectionLine, shred, shredAbstract, type BBox, type Block } from '../src/index.ts'

const page = { width: 600, height: 800 }
function block(text: string, y: number, size = 10, pageNumber = 1, left = 60, right = 520): Block {
  const bbox: BBox = [left, y, right, y + size]
  return { kind: 'text', page: pageNumber, bbox, lines: [{ bbox, spans: [{
    text, bbox, size, fontName: null, bold: size > 10, italic: false, mono: false, math: false,
  }] }] }
}

test('assembles centered title lines and skips the byline above a translated abstract', () => {
  const result = shred({ pages: [page, page], pageCount: 2, info: {}, blocks: [
    block('A Scalable Architecture for', 75, 18, 1, 70, 530),
    block('Large Language Models', 96, 18, 1, 140, 460),
    block('김영희', 140), block('초록', 190, 12),
    block('논문의 첫 번째 초록 문장이다. 연구 과정과 결과를 자세히 서술하여 논문의 흐름을 설명한다.', 220),
    block('An English Translation of the Paper Title', 50, 14, 2),
    block('Younghee Kim', 90, 9, 2), block('Seoul University', 107, 8, 2),
    block('Abstract', 140, 12, 2),
    block('This second abstract reports findings from the study. It is part of the document body.', 160, 10, 2),
  ] })
  expect(result.title).toBe('A Scalable Architecture for Large Language Models')
  expect(result.posts[0]).toMatchObject({ kind: 'heading', text: result.title, source: { bbox: [70, 75, 530, 114] } })
  expect(result.authors).toEqual(['김영희'])
  const texts = result.posts.map(post => post.text)
  expect(texts).not.toContain('Large Language Models')
  expect(texts).not.toContain('Younghee Kim')
  expect(texts).not.toContain('Seoul University')
  expect(texts).toContain('An English Translation of the Paper Title')
})

test('attaches full small-print definitions to the packed piece containing the same-page marker', () => {
  const opening = 'An initial paragraph provides sufficient background for the study and its research questions. '
  const result = shred({ pages: [page, page], pageCount: 2, info: {}, blocks: [
    block(opening + 'This clause cites an explanatory note.1) The paragraph then concludes.', 150),
    block('1) First line', 650, 8), block('and a hanging continuation.', 660, 8, 1, 72),
    block('2) Definition with no marker on this page.', 680, 8),
    block('This unrelated paragraph has a different marker.2)', 100, 10, 2),
  ] }, { target: 65, min: 25, keep_max: 100, hard_max: 120 })
  const annotated = result.posts.filter(post => post.meta.footnotes.length)
  expect(annotated).toHaveLength(1)
  expect(annotated[0].text).toContain('note.1)')
  expect(annotated[0].meta.footnotes).toEqual(['1) First line and a hanging continuation.'])
  expect(result.normalizedText).not.toContain('hanging continuation')
  expect(result.normalizedText).toContain('2) Definition with no marker')
  expect(result.posts.find(post => post.source.page === 2)?.meta.footnotes).toEqual([])
  for (const post of result.posts) expect(result.normalizedText.slice(post.src_start, post.src_end)).toBe(post.text)
})

test('keeps ambiguous definitions and body-sized numbered lists in reading order', () => {
  const result = shred({ pages: [page], pageCount: 1, info: {}, blocks: [
    block('Two competing inline markers.1) for the same note.1) Prevent attaching the definition to the wrong post.', 180),
    block('1) A body-sized numbered list item.', 640),
    block('1) An ambiguous small-print definition.', 690, 8),
  ] })
  expect(result.posts.every(post => post.meta.footnotes.length === 0)).toBe(true)
  expect(result.normalizedText).toContain('body-sized numbered list')
  expect(result.normalizedText).toContain('ambiguous small-print definition')
})

test('recognizes bilingual section labels before and after PDF paragraph assembly', () => {
  expect(sectionLine('참고문헌 (References)', false)).toBe(true)
  expect(sectionLine('A reference to the previous section.', false)).toBe(false)
})

test('folds superscript and symbol footnotes and preserves the printed page label', () => {
  const result = shred({ pages: [{ ...page, label: '93' }], pageCount: 1, info: {}, blocks: [
    block('The measurements¹ and the model† were independently replicated in this study.', 180),
    block('1 Measurements were averaged across runs.', 640, 8),
    block('† Reproduced with permission.', 660, 8),
  ] })
  expect(result.posts).toHaveLength(1)
  expect(result.posts[0].source).toMatchObject({ page: 1, page_label: '93' })
  expect(result.posts[0].meta.footnotes).toEqual(['1 Measurements were averaged across runs.', '† Reproduced with permission.'])
})

test('chooses a Korean abstract before front-matter filtering and follows it across a page break', () => {
  const korean = '이 연구는 다양한 조건에서 관찰한 결과를 정리한다.'
  const continued = '다음 쪽에서는 자료와 실제 관찰 결과를 비교한다.'
  const doc = { pageCount: 2, pages: [page, page], info: {}, blocks: [
    block('다양한 학술 자료의 읽기 과정에 관한 연구', 55, 17),
    block('김영희', 95),
    block('< 국문 초 록 > ' + korean, 240),
    block('† 저자 소속 및 교신 정보', 720, 8),
    block('2 학술지 발행 정보', 35, 8, 2),
    block('논문 제목과 학술지 정보 247', 65, 8, 2),
    block(continued, 110, 10, 2),
    block('주제어(keywords) 문헌, 독서', 150, 10, 2),
    block('ABSTRACT. An English translation summarizing the results.', 177, 10, 2),
    block('Key words. reading, documents', 230, 10, 2),
  ] }
  expect(shredAbstract(doc, 'ko')).toEqual({ abstract: korean + '\n\n' + continued, abstract_kind: 'explicit' })
  expect(shredAbstract(doc, 'en')).toEqual({ abstract: 'An English translation summarizing the results.', abstract_kind: 'explicit' })
})

test('requires both first-page boundaries to infer an unlabeled excerpt', () => {
  const lines = [
    'This research studies how people read scientific work and review key passages in the original document.',
    'Several sessions show that a reliable starting point matters when researchers move between reading and writing.',
    'These observations motivate a reader designed around the printed document and its stable archive.',
  ]
  const paragraph = block('', 205)
  paragraph.lines = lines.map((text, index) => block(text, 205 + index * 12).lines[0])
  const front = [block('An Example of a Research Paper', 65, 18), block('Example University', 125), paragraph]
  const metadata = block('Date: December 2026', 300, 9)
  const intro = block('1 Introduction', 85, 12, 2)
  const input = (blocks: Block[]) => ({ pageCount: 2, pages: [page, page], info: {}, blocks })
  expect(shredAbstract(input([...front, metadata, intro]), 'en')).toEqual({ abstract: lines.join(' '), abstract_kind: 'inferred' })
  for (const blocks of [[...front, metadata], [...front, intro], [...front, block('차례', 310), metadata, intro]]) {
    expect(shredAbstract(input(blocks), 'en')).toEqual({ abstract: null, abstract_kind: 'none' })
  }
})

test('joins sentence continuations and keeps the paragraph break', () => {
  const doc = { pageCount: 1, pages: [page], info: {}, blocks: [block('Abstract', 140, 12),
    block('The analysis provides reliable results. We', 160), block('compare several examples from published papers.', 172),
    block('The depth of representations is of central importance', 250), block('for many applications.', 262),
    block('Introduction', 310, 12), block('Body text follows.', 330)] }
  expect(shredAbstract(doc, 'en').abstract).toBe('The analysis provides reliable results. We compare several examples from published papers.\n\nThe depth of representations is of central importance for many applications.')
})

test('finds the actual abstract after a table of contents and stops at the introduction', () => {
  const abstract = '본 연구는 독서 방법과 문헌 정리의 연관성을 조사한다.'
  for (const intro of ['Ⅰ. 서론', '1. 서 론']) {
    const doc = { pageCount: 2, pages: [page, page], info: {}, blocks: [block('차례', 100),
      block('국문초록', 120, 8), block('2. 이론적 배경', 135, 8), block('3. 결론', 150, 8),
      block('국문초록', 150, 12, 2), block(abstract, 175, 10, 2), block(intro, 225, 10, 2),
      block('이 문장은 논문의 서론에 속한다.', 250, 10, 2)] }
    expect(shredAbstract(doc, 'ko')).toEqual({ abstract, abstract_kind: 'explicit' })
  }
})

test('skips translated titles and bylines placed below the abstract label', () => {
  const abstract = 'This study identifies reliable ways to read scientific papers. The analysis covers several types of formatting.'
  const doc = { pageCount: 2, pages: [page, page], info: {}, blocks: [block('국문초록', 120, 12),
    block('본 연구는 여러 배치 방식에서 문헌을 읽는 과정의 차이를 조사한다.', 150), block('핵심어 독서, 문헌', 180),
    block('Abstract', 100, 12, 2), block('A Study on Reliable Abstract Extraction', 130, 12, 2),
    block('Methods for Reading Research Papers', 145, 12, 2), block('Park, Chaelin', 170, 9, 2),
    block(abstract, 200, 10, 2), block('KEYWORDS reading, documents', 280, 10, 2)] }
  expect(shredAbstract(doc, 'en')).toEqual({ abstract, abstract_kind: 'explicit' })
  doc.blocks.splice(4, 2, block('Decipherment and Interpretation of the Original Document', 130, 10.49, 2))
  expect(shredAbstract(doc, 'en')).toEqual({ abstract, abstract_kind: 'explicit' })
})

test('drops an index-terms line even when PDF layout groups it with the abstract', () => {
  const abstract = 'We extract keywords from text and compare them with sentences.'
  const merged = block('', 160)
  merged.lines = [block(abstract, 160).lines[0], block('Index Terms—evaluation, layout', 172).lines[0]]
  const doc = { pageCount: 1, pages: [page], info: {}, blocks: [block('Abstract', 140, 12), merged,
    block('Text after the boundary ends up outside the abstract.', 210)] }
  expect(shredAbstract(doc, 'en')).toEqual({ abstract, abstract_kind: 'explicit' })
})
