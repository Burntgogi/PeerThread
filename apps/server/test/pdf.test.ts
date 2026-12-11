import { expect, test } from 'vitest'
import { fileURLToPath } from 'node:url'
import { pageBlocks, extractPdf } from '../src/ingest/pdf.ts'
import { visualRegions } from '../src/ingest/media.ts'
import { shred, type Block } from '@xpaper/shredder'
import { charLen } from '@xpaper/shared'

test('reads the left column before the right between full-width bands', () => {
  function item(text: string, left: number, right: number, top: number) {
    return {
      text, bbox: [left, top, right, top + 10] as [number, number, number, number], size: 10,
      baseline: top + 8, bold: false, italic: false, mono: false, math: false, fontName: null,
    }
  }
  const blocks = pageBlocks([
    item('Title across both columns', 90, 510, 20),
    ...[90, 104, 118].flatMap((y, index) => [
      item('left ' + index, 52, 282, y), item('right ' + index, 318, 548, y),
    ]),
    item('Full-width caption', 90, 510, 170),
  ], 600, 1)
  expect(blocks.map(block => block.lines.flatMap(line => line.spans.map(span => span.text)))).toEqual([
    ['Title across both columns'], ['left 0', 'left 1', 'left 2'], ['right 0', 'right 1', 'right 2'], ['Full-width caption'],
  ])
})

test.each([
  { id: '1706.03762', figures: 5, tables: 4, equations: 6 },
  { id: '1512.03385', figures: 7, tables: 15, equations: 2 },
])('detects and links media in $id', async ({ id, figures, tables, equations }) => {
  const doc = await extractPdf(fileURLToPath(new URL('./fixtures/' + id + '.pdf', import.meta.url)))
  const { posts } = shred(doc)
  const text = posts.filter(post => post.kind === 'text' || post.kind === 'list')
  expect(text.filter(post => charLen(post.text) >= 40 && charLen(post.text) <= 200).length / text.length).toBeGreaterThanOrEqual(0.90)
  const media = posts.flatMap(post => post.media ?? [])
  expect(media.filter(item => item.type === 'figure')).toHaveLength(figures)
  expect(media.filter(item => item.type === 'table')).toHaveLength(tables)
  expect(media.filter(item => item.type === 'equation')).toHaveLength(equations)
  expect(media.some(item => item.type === 'equation' && item.label === '(1)')).toBe(true)
  for (const item of media) {
    expect(item.bbox).not.toBeNull()
    const [x0, y0, x1, y1] = item.bbox!
    const page = doc.pages[item.page - 1]
    expect(x0).toBeGreaterThanOrEqual(0)
    expect(y0).toBeGreaterThanOrEqual(0)
    expect(x1).toBeLessThanOrEqual(page.width)
    expect(y1).toBeLessThanOrEqual(page.height)
    expect(x1).toBeGreaterThan(x0)
    expect(y1).toBeGreaterThan(y0)
  }
  expect(posts.some(post => post.mediaRefs?.length)).toBe(true)
  for (const post of posts) for (const seq of post.mediaRefs ?? []) {
    expect(posts[seq - 1].mentionedBy).toContain(post.seq)
  }
}, 15_000)

test('keeps a caption when visual geometry is unavailable', () => {
  const box = [50, 80, 200, 90] as const
  const bbox = [...box] as [number, number, number, number]
  const block: Block = { page: 1, kind: 'text', bbox, lines: [{ bbox, spans: [{
    bbox, text: 'Figure 1: An example figure.', size: 10, fontName: null,
    bold: false, italic: false, mono: false, math: false,
  }] }] }
  expect(visualRegions([block], 600, 800, { images: [], paths: [] }, 1)[0]).toMatchObject({
    kind: 'media', media: { type: 'figure', page: 1, display: 'page', bbox: null, caption: block.lines[0].spans[0].text },
  })
})

function textCell(text: string, bbox: Block['bbox'], bold = false): Block {
  return { kind: 'text', page: 2, bbox, lines: [{ bbox, spans: [{
    text, bbox, size: 10, fontName: null, bold, italic: false, math: false, mono: false,
  }] }] }
}

test.each(['above', 'below', 'absent'])('collects vector bars and axis labels with caption %s', position => {
  const paths: Block['bbox'][] = [[50, 80, 50, 160], [50, 160, 180, 160],
    [70, 85, 80, 160], [100, 90, 110, 160], [130, 100, 140, 160]]
  const labels = ['0', '20', '40', '60', 'Score'].map((value, i) =>
    textCell(value, [35, 85 + i * 14, 49, 92 + i * 14]))
  const captionY = position === 'above' ? 45 : 177
  const caption = textCell('Fig. 1: Score distribution.', [50, captionY, 175, captionY + 10])
  const prose = textCell('An unrelated paragraph.', [50, 225, 200, 235])
  const blocks = position === 'absent' ? labels : [...labels, caption]
  const result = visualRegions([...blocks, prose], 600, 800, { images: [], paths }, 2)
  expect(result).toHaveLength(2)
  expect(result[0]).toMatchObject({ kind: 'media', media: { type: 'figure', page: 2,
    display: 'crop', label: position === 'absent' ? null : 'Fig. 1', alt_text: '0\n20\n40\n60\nScore' } })
  expect(result[0].bbox[0]).toBeLessThan(35)
  expect(result[0].bbox[3]).toBeGreaterThan(160)
  expect(result[1]).toEqual(prose)
})

test('collects a caption continuation and a sparse full table down to its last rule', () => {
  const blocks = [textCell('Table 3 Measurements', [50, 40, 200, 50], true),
    textCell('with a long explanatory caption.', [50, 52, 220, 63]),
    textCell('Header', [55, 81, 100, 90]), textCell('60.07', [66, 185, 100, 195])]
  const result = visualRegions(blocks, 600, 800, { images: [],
    paths: [[50, 77, 230, 77], [50, 92, 230, 92], [50, 209, 230, 209]] }, 2)
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ bbox: [47, 37, 233, 212], media: { page: 2, label: 'Table 3',
    caption: 'Table 3 Measurements with a long explanatory caption.', alt_text: 'Header\n60.07' } })
})

test('assigns successive ruled grids to their captions before extending a nearby image', () => {
  const blocks = [
    textCell('Table 3: First results.', [50, 50, 205, 60]),
    textCell('First grid', [60, 91, 110, 101]),
    textCell('Table 4: Further results.', [50, 124, 205, 134]),
    textCell('Second grid', [60, 160, 120, 170]),
    textCell('Figure 4: Measured latency.', [50, 280, 205, 290]),
  ]
  const paths: Block['bbox'][] = [73, 89, 116, 147, 157, 190].map(y => [50, y, 205, y])
  const images: Block['bbox'][] = [[50, 147, 205, 190], [50, 198, 205, 273]]
  const result = visualRegions(blocks, 600, 800, { paths, images }, 2)
  expect(result.map(b => b.kind === 'media' && [b.media.label, b.media.alt_text, b.media.bbox])).toEqual([
    ['Table 3', 'First grid', [47, 47, 208, 119]],
    ['Table 4', 'Second grid', [47, 121, 208, 193]],
    ['Figure 4', '', [47, 195, 208, 293]],
  ])
})

test('separates a label and adjacent prose grouped into one PDF block', () => {
  const label = textCell('Accuracy', [70, 130, 95, 143])
  const prose = textCell('Outside the chart.', [230, 130, 330, 143])
  const mixed = { ...label, bbox: [70, 130, 330, 143] as Block['bbox'], lines: [
    { bbox: [70, 130, 330, 143] as Block['bbox'], spans: [...label.lines[0].spans, ...prose.lines[0].spans] },
  ] }
  const caption = textCell('Figure 1: Measurements.', [50, 175, 180, 185])
  const result = visualRegions([mixed, caption], 600, 800, { images: [[50, 80, 190, 165]], paths: [] }, 2)
  expect(result[0]).toEqual(prose)
  expect(result[1]).toMatchObject({ media: { alt_text: 'Accuracy' } })
})

test('keeps adjacent uncaptioned teaser panels in one media post', () => {
  const charts: Block['bbox'][] = [[50, 80, 160, 175], [166, 80, 276, 175]]
  const cells = charts.flatMap(([x]) => ['Time', '0', '20', '40', '60'].map((t, i) =>
    textCell(t, [x + 5, 81 + i * 16, x + 25, 90 + i * 16])))
  const result = visualRegions(cells, 600, 800, { paths: [], images: charts }, 2)
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ bbox: [47, 77, 279, 178], media: { type: 'figure', label: null } })
})

test('keeps first-line and hanging indents in one paragraph at a loose (Korean journal) line pitch', () => {
  const item = (text: string, left: number, right: number, top: number) => ({
    text, bbox: [left, top, right, top + 10] as [number, number, number, number], size: 10,
    baseline: top + 8, bold: false, italic: false, mono: false, math: false, fontName: null,
  })
  const pitch = 16.6
  const blocks = pageBlocks([
    item('첫 문단의 마지막 줄이다.', 57, 200, 40),
    item('둘째 문단은 들여 쓴 첫 줄로 시작하고 오른쪽 끝까지 채운다', 66, 363, 40 + pitch),
    item('이어지는 줄은 왼쪽 끝에서 시작한다', 57, 363, 40 + pitch * 2),
    item('마지막 줄.', 57, 150, 40 + pitch * 3),
    item('노유정 (2024, 9, 1). 클릭 몇 번에 찾아낸 딥페이크봇 음란물 합성까지 1', 57, 363, 40 + pitch * 5),
    item('분 남짓. <파이낸셜뉴스>.', 82, 200, 40 + pitch * 6),
    item('https://www.fnnews.com/news/202409011913440932', 82, 330, 40 + pitch * 7),
  ], 420, 1)
  expect(blocks.map(block => block.lines.length)).toEqual([1, 3, 3])
})
