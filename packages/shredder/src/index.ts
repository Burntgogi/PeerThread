import { charLen, defaultSettings, emptyPostMeta } from '@xpaper/shared'
import type { ExtractedDoc, Options, PostDraft, SectionDraft, SectionKind } from './types.ts'
import { classifier, measurement, appendixTitle } from './classify.ts'
import { pack } from './pack.ts'
import { linkReferences, referenceReader } from './references.ts'
import { prepare, usableTitle, usableAuthor } from './prepare.ts'
import { groupBlocks } from './group.ts'
import { extractFootnotes } from './footnotes.ts'
import { extractAbstract } from './abstract.ts'

export type { BBox, Span, Block, Line, ExtractedDoc } from './types.ts'
export { continuesParagraph, spaceGlyphs, koreanBreaks, type BreakJoiner } from './korean.ts'
export { sectionLine } from './classify.ts'
export { pack } from './pack.ts'
export { abstractStart, abstractEnd, abstractLanguage, abstractNote, firstPageAbstract } from './abstract.ts'

export function shredAbstract(doc: ExtractedDoc, lang: 'ko' | 'en') {
  return extractAbstract(doc, prepare(doc), lang)
}

export function shred(doc: ExtractedDoc, options: Options = defaultSettings.shred) {
  const { blocks: candidates, bodySize, titleBlock, frontMatter, inferredAuthors, breakJoins } = prepare(doc)
  const { blocks, byBlock } = extractFootnotes(candidates, doc.pages, bodySize, frontMatter, breakJoins)
  const rules = classifier(bodySize, titleBlock)
  const references = referenceReader(blocks, breakJoins)
  const { refs } = references
  const sections: SectionDraft[] = []
  const posts: PostDraft[] = []
  const normalized: string[] = []
  let offset = 0
  let appendix = false
  const startSection = (title: string, level: number, kind: SectionKind) =>
    sections.push({ title, level, kind, first_seq: posts.length + 1, last_seq: posts.length })
  let thread = 0
  const consumed = new Set<number>()
  for (const [index, item] of blocks.entries()) {
    if (consumed.has(index)) continue
    const { block, spans, size } = item
    if (block.kind !== 'media' && frontMatter.has(item)) continue
    if (/^[∗*†‡\u239b-\u23b3\s]+$/u.test(item.text)) continue
    const media = block.kind === 'media' ? { ...block.media, page: block.page } : undefined
    const styled = size >= 1.08 * bodySize || spans.some(span => span.bold)
    const heading = rules.isHeading(item)
    if (references.consume(index, heading, styled) || item.numeric) continue
    const { kind, parts, text } = groupBlocks(blocks, frontMatter, breakJoins, rules, consumed, index)
    const mathHeavy = spans.filter(span => span.math).reduce((sum, span) => sum + span.text.length, 0) > item.text.length * 0.35
    if (heading) {
      if (appendixTitle.test(text) || /^(?:Appendix|부록)/iu.test(text)) appendix = true
      const abstract = /^(?:abstract|초록)$/iu.test(text)
      const level = /^\d+\)/u.test(text) ? 2 : text.match(/^\d+(?:\.\d+)*/u)?.[0].split('.').length ?? 1
      startSection(text, level, abstract ? 'abstract' : appendix ? 'appendix' : 'body')
    }
    if (!sections.length) startSection('본문', 1, 'body')
    const sourceAt = (position: number) => parts.findLast(part => part.start <= position)?.block ?? block
    const footnotes = parts.flatMap(part => (byBlock.get(part.block) ?? [])
      .map(note => ({ text: note.text, offset: part.start + note.offset })))
    const pieces = (kind === 'text' || kind === 'list' ? pack(text, options).filter(piece => !measurement(text.slice(piece.start, piece.end))) : [
      { start: 0, end: text.length, cut_before: false, cut_after: false, overflow: false },
    ]).filter(piece => text.slice(piece.start, piece.end).trim().length > 0)
    if (!pieces.length) continue
    normalized.push(text)
    thread++
    for (const [pos, piece] of pieces.entries()) {
      const value = text.slice(piece.start, piece.end)
      const origin = sourceAt(piece.start)
      const bbox = media ? media.bbox : origin.bbox
      posts.push({
        seq: posts.length + 1, section: sections.length - 1, thread, pos: pos + 1, len: pieces.length, text: value, kind,
        src_start: offset + piece.start, src_end: offset + piece.end,
        source: { page: origin.page, page_label: doc.pages[origin.page - 1]?.label, bbox },
        meta: { ...emptyPostMeta, cut_before: piece.cut_before, cut_after: piece.cut_after, overflow: piece.overflow,
          math_heavy: mathHeavy, figure_label: media?.label ?? null,
          footnotes: footnotes.filter(note => note.offset >= piece.start && note.offset < piece.end).map(note => note.text) },
        ...(media ? { media } : {}),
      })
    }
    sections.at(-1)!.last_seq = posts.length
    offset += text.length + 1
  }
  linkReferences(posts, refs)
  const validPages = new Set(posts.map(post => post.source.page))
  const warnings = doc.pages.flatMap((_, index) => validPages.has(index + 1) || blocks.some(item => item.block.page === index + 1)
    ? [] : [String(index + 1) + '쪽에서 텍스트를 추출하지 못했습니다. 원본 PDF에서 확인해 주세요.'])
  const allText = normalized.join('\n')
  const lang = charLen(allText.replace(/[^\p{Script=Hangul}]/gu, '')) > allText.length * 0.15 ? 'ko' : 'en'
  return {
    posts, sections, refs, normalizedText: allText, warnings, ...extractAbstract(doc, { blocks: candidates, bodySize, titleBlock, breakJoins }, lang),
    title: usableTitle(doc.info.title) ?? titleBlock?.text ?? null,
    authors: usableAuthor(doc.info.author)
      ? doc.info.author!.split(/\s*;\s*|\s*,\s*(?=\p{Lu}[\p{Ll}])/u).map(author => author.trim()).filter(Boolean)
      : [...new Set(inferredAuthors)],
    lang,
  }
}
