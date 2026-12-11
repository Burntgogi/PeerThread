import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelCatalogPicker } from '../src/components/common/ModelCatalogPicker.tsx'
import { Markdown } from '../src/components/common/Markdown.tsx'
import { describe, expect, it } from 'vitest'
import { emptyPostMeta, type Post, type Section } from '@xpaper/shared'
import {
  classifyMediaAspect,
  computeMediaCrop,
  defaultCropPaddingPt,
  validateMediaBbox,
  validateMediaPage,
} from '../src/lib/mediaMath.ts'
import {
  filterOutlineSections,
  groupTimelineBatchPosts,
  isBogusSectionTitle,
  isNoiseFragmentPost,
  isNumericOrUnitFragment,
} from '../src/lib/timelineNoise.ts'
import {
  normalizeLatexDelimiters,
  parseXPaperSeqHref,
} from '../src/lib/postRefLinkify.ts'
import {
  filterModelsByQuery,
  groupProviderModels,
  inferModelGroup,
  splitModelId,
} from '../src/lib/modelCatalog.ts'
import type { ProviderModelItem } from '../src/lib/api.ts'

function makePaperPost(
  id: number,
  seq: number,
  text: string,
  overrides: Partial<Extract<Post, { author_type: 'paper' }>> = {},
): Extract<Post, { author_type: 'paper' }> {
  return {
    id,
    paper_id: 1,
    revision: 2,
    author_type: 'paper',
    agent: null,
    kind: 'text',
    seq,
    text,
    char_len: text.length,
    tags: [],
    source: { page: 1, bbox: null },
    meta: { ...emptyPostMeta },
    section: { id: 1, title: '1 Introduction', kind: 'body' },
    thread: { id: seq, pos: 1, len: 1 },
    parent_id: null,
    root_id: null,
    status: 'done',
    liked: false,
    like_note: null,
    reply_count: 0,
    created_at: '2026-11-24T00:00:00.000Z',
    ...overrides,
  }
}

function makeSection(id: number, title: string, first_seq: number, last_seq: number, post_count = 5): Section {
  return {
    id,
    ord: id,
    level: 1,
    title,
    kind: 'body',
    first_seq,
    last_seq,
    post_count,
  }
}

function makeModel(id: string, name = id): ProviderModelItem {
  return {
    id,
    name,
    context_window: 131072,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

describe('mediaMath edge cases & validation', () => {
  it('keeps generated crop bounds inside the page and canvas dimensions capped', () => {
    for (let i = 0; i < 180; i++) {
      const viewportWidth = 60 + (i * 109) % 5000
      const viewportHeight = 60 + (i * 211) % 5300
      const maxCanvasPx = 64 + (i * 23) % 2400
      const crop = computeMediaCrop({ viewportWidth, viewportHeight, display: 'crop',
        bbox: [viewportWidth * 0.95, viewportHeight * 0.9, -i, viewportHeight * 0.1],
        targetCssWidth: 150 + i * 12, paddingPt: i % 20, dpr: 1 + i % 4, maxCanvasPx })
      expect(crop.cropX).toBeGreaterThanOrEqual(0)
      expect(crop.cropY).toBeGreaterThanOrEqual(0)
      expect(crop.cropX + crop.cropWidth).toBeLessThanOrEqual(viewportWidth + 1e-8)
      expect(crop.cropY + crop.cropHeight).toBeLessThanOrEqual(viewportHeight + 1e-8)
      expect(crop.canvasWidth).toBeGreaterThanOrEqual(1)
      expect(crop.canvasHeight).toBeGreaterThanOrEqual(1)
      expect(Math.max(crop.canvasWidth, crop.canvasHeight)).toBeLessThanOrEqual(maxCanvasPx)
    }
  })
  it('validates 1-based page numbers strictly against numPages', () => {
    expect(validateMediaPage(1)).toBe(true)
    expect(validateMediaPage(5, 10)).toBe(true)
    expect(validateMediaPage(0)).toBe(false)
    expect(validateMediaPage(-2)).toBe(false)
    expect(validateMediaPage(1.5)).toBe(false)
    expect(validateMediaPage(Number.NaN)).toBe(false)
    expect(validateMediaPage(11, 10)).toBe(false)
    expect(validateMediaPage(undefined)).toBe(false)
  })

  it('detects missing, non-finite, degenerate, and out-of-bounds bboxes', () => {
    expect(validateMediaBbox(null, 612, 792)).toEqual({ valid: false, reason: 'missing_bbox' })
    expect(validateMediaBbox([Number.NaN, 10, 200, 100], 612, 792)).toEqual({
      valid: false,
      reason: 'invalid_bbox',
    })
    expect(validateMediaBbox([100, 100, 101, 101], 612, 792)).toEqual({
      valid: false,
      reason: 'degenerate_bbox',
    })
    expect(validateMediaBbox([700, 100, 800, 200], 612, 792)).toEqual({
      valid: false,
      reason: 'out_of_bounds_bbox',
    })
    expect(validateMediaBbox([-50, -30, -10, -5], 612, 792)).toEqual({
      valid: false,
      reason: 'out_of_bounds_bbox',
    })
    // Inverted coordinates still normalize and clamp cleanly
    expect(validateMediaBbox([500, 300, 100, 100], 612, 792)).toEqual({
      valid: true,
      rect: [100, 100, 500, 300],
    })
  })

  it('handles DPR scaling, padding clamping, and extreme aspect ratios safely', () => {
    const eqPlan = computeMediaCrop({
      viewportWidth: 612,
      viewportHeight: 792,
      bbox: [2, 420, 610, 445],
      display: 'crop',
      targetCssWidth: 540,
      dpr: 2,
      paddingPt: defaultCropPaddingPt('equation'),
    })
    expect(eqPlan.effectiveDisplay).toBe('crop')
    expect(eqPlan.cropX).toBe(0)
    expect(eqPlan.cropWidth).toBe(612)
    expect(eqPlan.cropY).toBe(417)
    expect(eqPlan.cropHeight).toBe(31)
    expect(eqPlan.canvasWidth).toBeGreaterThan(1000)

    const tallPlan = computeMediaCrop({
      viewportWidth: 612,
      viewportHeight: 792,
      bbox: [47, 74, 289, 699],
      display: 'crop',
      targetCssWidth: 540,
      dpr: 2,
      paddingPt: 10,
      maxCanvasPx: 3600,
    })
    expect(tallPlan.effectiveDisplay).toBe('crop')
    expect(Math.max(tallPlan.canvasWidth, tallPlan.canvasHeight)).toBeLessThanOrEqual(3600)

    // Wide table & tall figure classification
    expect(classifyMediaAspect(478, 214, 'table', 'crop').isWideTable).toBe(true)
    expect(classifyMediaAspect(242, 626, 'figure', 'crop').isTallMedia).toBe(true)
    expect(classifyMediaAspect(478, 358, 'figure', 'crop').isTallMedia).toBe(false)
    expect(classifyMediaAspect(612, 792, 'table', 'page').isWideTable).toBe(false)
  })
})

describe('timelineNoise fragment grouping & outline filtering', () => {
  it('classifies numeric/unit/symbol fragments accurately without false positives', () => {
    const noisy = [
      '150',
      '60.07',
      '×4.5',
      '144.0 G',
      '32.0 G',
      '1.05 GB',
      '4.5 KB',
      '80.1 MB',
      '25.0 M',
      '41.39 (21.5 tok/s)',
      '',
      '',
      '-0.42%',
    ]
    for (const s of noisy) {
      expect(isNumericOrUnitFragment(s), `expected noise: ${s}`).toBe(true)
    }

    const valid = [
      '1 Introduction',
      'Transformer (Standard)',
      'MemOnce achieves 60.07% accuracy with 144.0 G memory.',
      '4.2 Main Results',
      'Table 2 shows the benchmark comparison.',
    ]
    for (const s of valid) {
      expect(isNumericOrUnitFragment(s), `expected non-noise: ${s}`).toBe(false)
    }
  })

  it('collapses consecutive legacy numeric text posts while preserving prose, media, and liked posts', () => {
    const posts: Post[] = [
      makePaperPost(1, 1, 'MemOnce introduces a scalable memory architecture for long-context language models.'),
      makePaperPost(2, 2, '150'),
      makePaperPost(3, 3, '60.07'),
      makePaperPost(4, 4, '×4.5'),
      makePaperPost(5, 5, '144.0 G'),
      makePaperPost(6, 6, '32.0 G'),
      makePaperPost(7, 7, 'The encoder compresses historical states into a fixed active cache.'),
      makePaperPost(8, 8, '60', { liked: true }), // user-liked post stays visible
      makePaperPost(9, 9, ''),
      makePaperPost(10, 10, ''),
    ]

    expect(isNoiseFragmentPost(posts[0])).toBe(false)
    expect(isNoiseFragmentPost(posts[1])).toBe(true)
    expect(isNoiseFragmentPost(posts[5])).toBe(true)
    expect(isNoiseFragmentPost(posts[7])).toBe(false)

    const grouped = groupTimelineBatchPosts(posts)
    expect(grouped).toHaveLength(5)
    expect(grouped[0].kind).toBe('post')
    expect(grouped[1].kind).toBe('fragments')
    if (grouped[1].kind === 'fragments') {
      expect(grouped[1].posts.map(p => p.seq)).toEqual([2, 3, 4, 5, 6])
      expect(grouped[1].firstSeq).toBe(2)
      expect(grouped[1].lastSeq).toBe(6)
    }
    expect(grouped[2].kind).toBe('post')
    expect(grouped[3].kind).toBe('post')
    expect(grouped[4].kind).toBe('fragments')
    if (grouped[4].kind === 'fragments') {
      expect(grouped[4].posts.map(p => p.seq)).toEqual([9, 10])
    }
  })

  it('keeps short headings, citations and meaningful section names visible', () => {
    for (const title of ['AI', '결론', '4.2 Main Results', 'E.3 Top-K Retrieval Budget', 'Method']) {
      expect(isBogusSectionTitle(title)).toBe(false)
    }
    for (const post of [
      makePaperPost(1, 1, 'I', { kind: 'heading' }), makePaperPost(2, 2, 'No'),
      makePaperPost(3, 3, '[1]'), makePaperPost(4, 4, '[1–3, 8]'),
      makePaperPost(5, 5, '2', { meta: { ...emptyPostMeta, citations: [{ label: '2', ref_id: null }] } }),
    ]) expect(isNoiseFragmentPost(post)).toBe(false)
  })

  it('hides bogus measurement outline sections and merges their seq range into the preceding valid section', () => {
    const sections: Section[] = [
      makeSection(1, 'MemOnce: A Scalable Memory Architecture', 1, 18, 18),
      makeSection(2, '144.0 G', 19, 43, 25),
      makeSection(3, '32.0 G', 44, 46, 3),
      makeSection(4, '1 Introduction', 76, 129, 54),
      makeSection(5, 'F Additional Experimental Results', 996, 1334, 339),
      makeSection(6, 'Method', 1335, 1341, 7),
      makeSection(7, '1.05 GB', 1342, 1346, 5),
      makeSection(8, '4.5 KB', 1347, 1352, 6),
      makeSection(9, 'G Theoretical Analysis', 1600, 1667, 68),
    ]

    expect(isBogusSectionTitle('144.0 G')).toBe(true)
    expect(isBogusSectionTitle('1.05 GB')).toBe(true)
    expect(isBogusSectionTitle('1 Introduction')).toBe(false)

    const filtered = filterOutlineSections(sections)
    expect(filtered.hiddenCount).toBe(4)
    expect(filtered.sections.map(s => s.title)).toEqual([
      'MemOnce: A Scalable Memory Architecture',
      '1 Introduction',
      'F Additional Experimental Results',
      'Method',
      'G Theoretical Analysis',
    ])
    expect(filtered.sections[0].last_seq).toBe(46)
    expect(filtered.sections[0].post_count).toBe(46)
    expect(filtered.sections[3].last_seq).toBe(1352)
  })
})

describe('postRefLinkify (#123 refs & LaTeX normalization)', () => {
  it('links both posts in a shared-page Korean citation and preserves numeric hashtags', () => {
    const out = renderToStaticMarkup(createElement(Markdown, { content: '근거 [#7, #8, 3쪽] #2025년 #1차', onJumpToSeq() {} }))
    expect([...out.matchAll(/title="게시물 #(\d+) 위치로 이동"/g)].map(m => m[1])).toEqual(['7', '8'])
    expect(out).toContain('#2025년 #1차')
  })
  it('linkifies single refs, ranges, and middle-dot lists into xpaper-seq links', () => {
    const input = '근거 (#525), 범위 (#368–369) 및 (#193–#194), 목록 #25·29·30·33, 문장 #21 Transformer.'
    const out = renderToStaticMarkup(createElement(Markdown, { content: input, onJumpToSeq() {} }))
    expect([...out.matchAll(/title="게시물 #(\d+) 위치로 이동"/g)].map(m => m[1])).toEqual([
      '525', '368', '369', '193', '194', '25', '29', '30', '33', '21',
    ])
    expect(parseXPaperSeqHref('xpaper-seq:525')).toBe(525)
    expect(parseXPaperSeqHref('xpaper-seq:0')).toBeNull()
    expect(parseXPaperSeqHref('javascript:alert(1)')).toBeNull()
  })

  it('never linkifies inside code blocks, inline code, math, URLs, headings, or hex colors', () => {
    const input = [
      '## 1. 제목 #12',
      '인라인 코드 `#999` 및 색상 #1d9bf0 와 #123abc 는 유지.',
      '수식 $x_{#42} + y$ 및 $$M_{#10} = 0$$ 도 유지.',
      '링크 https://example.com/page#123 및 [기존](#456) 도 유지.',
      '```ts',
      'const x = "#777"',
      '```',
      '본문 참조 #88 만 링크.',
    ].join('\n')

    const content = input + '\n\nSetext #24\n---\n\ncolor: #123 and background: #4567\n\n~~~ts\n#1'
    const out = renderToStaticMarkup(createElement(Markdown, { content, onJumpToSeq() {} }))
    expect([...out.matchAll(/title="게시물 #(\d+) 위치로 이동"/g)].map(m => m[1])).toEqual(['88'])

  })

  it('normalizes \\[...\\] and \\(...\\) and single-line $$...$$ outside code', () => {
    const raw = '인라인 \\(L/r\\) 그리고 블록 \\[M_t = H_{L/2}\\] 및 코드 `\\(a+b\\)`'
    const normalized = normalizeLatexDelimiters(raw)
    expect(normalized).toContain('$L/r$')
    expect(normalized).toContain('\n\n$$\nM_t = H_{L/2}\n$$\n\n')
    expect(normalized).toContain('`\\(a+b\\)`')
  })
})

describe('modelCatalog grouping & long ID support', () => {
  const sampleModels: ProviderModelItem[] = [
    makeModel('gpt-4.1-mini', 'GPT-4.1 Mini'),
    makeModel('gpt-4.1', 'GPT-4.1'),
    makeModel('mistral-medium-3', 'Router · Mistral Medium 3'),
    makeModel('glm-4-flash', 'Router · GLM 4 Flash'),
    makeModel('local1/qwen-2.5-32b-instruct-q4', 'Local 1 · Qwen 2.5 32B Instruct Q4'),
    makeModel('local1/qwen-2.5-14b-instruct-q4', 'Local 1 · Qwen 2.5 14B Instruct Q4'),
    makeModel('local2/gemma-3-27b-it-qat', 'Local 2 · Gemma 3 27B IT QAT'),
  ]

  it('exposes the full selected model and the search field to keyboard users', () => {
    const id = sampleModels[4].id
    const html = renderToStaticMarkup(createElement(ModelCatalogPicker, {
      models: sampleModels, mode: 'select', selectedModelId: id,
    }))
    expect(html).toContain('aria-label="모델 검색"')
    expect(html).toContain(`title="${id}" aria-pressed="true"`)
  })

  it('splits namespaced long IDs cleanly and infers groups', () => {
    expect(splitModelId('local1/qwen-2.5-32b-instruct-q4')).toEqual({
      prefix: 'local1',
      stem: 'qwen-2.5-32b-instruct-q4',
    })
    expect(splitModelId('gpt-4.1-mini')).toEqual({ prefix: null, stem: 'gpt-4.1-mini' })
    expect(inferModelGroup(sampleModels[0])).toBe('gpt')
    expect(inferModelGroup(sampleModels[2])).toBe('Router')
    expect(inferModelGroup(sampleModels[4])).toBe('local1')
  })

  it('groups models and supports multi-token search across ID, name, and group', () => {
    const groups = groupProviderModels(sampleModels)
    expect(groups.map(g => g.id)).toEqual(['gpt', 'Router', 'local1', 'local2'])

    const matched = filterModelsByQuery(sampleModels, 'local1 32b q4')
    expect(matched.map(m => m.id)).toEqual(['local1/qwen-2.5-32b-instruct-q4'])
  })
})
