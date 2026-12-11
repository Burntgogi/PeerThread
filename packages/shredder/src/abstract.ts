import { classifier } from './classify.ts'
import { blockText, continuesParagraph, joinParagraph, type BreakJoiner } from './korean.ts'
import type { Candidate, ExtractedDoc } from './types.ts'

type Language = 'ko' | 'en'
type Abstract = { abstract: string | null; abstract_kind: 'explicit' | 'inferred' | 'none' }

const abstractLabel = /^(?:[<〈《「【([]\s*((?:국\s*문|영\s*문)?\s*초\s*록|abstract)\s*[>〉》」】)\]]\s*(.*)|((?:국\s*문|영\s*문)?\s*초\s*록|abstract)(?:\s*[.:：–—-]\s*(.*)|\s*))$/iu
const keywordLabel = /^(핵\s*심\s*어|주\s*제\s*어|주\s*요\s*어|키워드|key\s*words?|index terms|subject headings)(\s*\([^)]*\))?(?=[:.：–—\s-]|$)/iu
const introduction = /^(?:(?:1|I|Ⅰ)[.)]?\s+)?(?:introduction|서\s*론|들어가며)$/iu
const structured = /^(?:Background|Context|Objective[s]?|Aims?|Methods?|Results?|Conclusions?)\s*[.:：](?:\s|$)/iu
const submission = /^(?:투\s*고\s*일|접\s*수\s*일|심\s*사\s*일|게\s*재\s*확\s*정)(?:\s|[:：]|$)/u
const footnote = /^[*†‡∗★]+\s*\S/u
const publicationNote = /^(?:Received|Accepted|Published|Article number|Date|Main Contact|Corresponding author|GitHub)\s*[:：]|^(?:Copyright|\d+(?:st|nd|rd|th) Conference)\b|^https?:\/\/\S+$/iu
const affiliation = /\b(?:university|institute|department|laboratory)\b|대학교|대학원|연구소/iu
const contents = /^(?:[<〈《「【([]\s*)?(?:목\s*차|차\s*례|(?:table of )?contents)(?:[>〉》」】)\]:：\s]|$)/iu
const contentsTitle = /^(?:[<〈《「【([]\s*)?(?:목\s*차|차\s*례|(?:table of )?contents)\s*[>〉》」】)\]:：]?$/iu
const numberedEntry = /^(?:\d+(?:\.\d+)*|[IVXⅠⅡⅢ]+)[.)]?\s+/iu
const terminal = /[.!?。！？][”’"')\]]*$/u
const byline = /^(?:\p{Lu}[\p{L}'’-]*[ ,]+){1,5}\p{Lu}[\p{L}'’-]*$/u

function keywords(text: string) {
  const match = text.match(keywordLabel)
  if (!match) return false
  const tail = text.slice(match[0].length).trim()
  return !tail || /^[:.：–—-]/u.test(tail) || Boolean(match[2]) ||
    (!terminal.test(tail) && (/\p{Script=Hangul}/u.test(match[1]) || match[1] === match[1].toUpperCase() || /[,;·]/u.test(tail)))
}

export function abstractStart(text: string) {
  const match = text.trim().match(abstractLabel)
  if (!match) return
  const label = match[1] ?? match[3]
  return { label, inline: match[2] ?? match[4] ?? '' }
}

export function abstractLanguage(text: string, label = ''): Language {
  if (/^영\s*문/u.test(label)) return 'en'
  if (/^국\s*문/u.test(label)) return 'ko'
  return (text.match(/\p{Script=Hangul}/gu)?.length ?? 0) > text.length * 0.15 ? 'ko' : 'en'
}

export function abstractEnd(text: string) {
  return keywords(text) || introduction.test(text) || submission.test(text)
}

export function abstractNote(text: string) {
  return footnote.test(text) || publicationNote.test(text)
}

export function firstPageAbstract(blocks: Array<{ text: string; page: number; kind: string; prose: boolean }>) {
  const boundary = blocks.findIndex(block => block.kind === 'heading' && block.page <= 2 && introduction.test(block.text))
  if (boundary < 0) return null
  const front = blocks.slice(0, boundary).filter(block => block.page === 1)
  if (front.some(block => contents.test(block.text))) return null
  const candidates = front.filter(({ text, kind, prose }) => kind === 'text' && prose &&
    text.length >= 250 && text.length <= 2500 && !abstractNote(text) &&
    (text.match(/[.!?。](?:\s|$)/gu)?.length ?? 0) >= 2)
  if (candidates.length !== 1) return null
  const candidate = candidates[0]
  const index = front.indexOf(candidate)
  const next = front[index + 1]
  if (!front.slice(0, index).some(block => affiliation.test(block.text))) return null
  if (!next || (next.kind !== 'media' && !publicationNote.test(next.text) && !/\b(?:Date|Main Contact|GitHub)\s*:/iu.test(next.text))) return null
  return candidate.text
}

// Some journals place the translated title and byline between the label and the first paragraph.
function translatedBylineEnd(blocks: Candidate[], start: number, bodySize: number) {
  const page = blocks[start].block.page
  const title = blocks[start + 1]
  if (!title || title.block.page !== page || title.block.kind !== 'text' || title.text.length < 15 ||
    title.size <= bodySize || terminal.test(title.text) || abstractEnd(title.text)) return start
  for (let i = start + 2; i <= start + 5 && i < blocks.length; i++) {
    const item = blocks[i]
    if (item.block.page !== page || item.block.kind !== 'text' || abstractEnd(item.text) || abstractStart(item.text)) break
    if (item.text.length <= 160 && !terminal.test(item.text) &&
      (byline.test(item.text) || affiliation.test(item.text) && /\([^)]*\)/u.test(item.text))) return i
    if (item.size <= bodySize * 1.05 || terminal.test(item.text)) break
  }
  const prose = blocks[start + 2]
  return /^(?:A|An|The)\s+\p{Lu}/u.test(title.text) && prose?.block.page === page && prose.block.kind === 'text' &&
    prose.size <= bodySize * 1.05 && /\p{Ll}[.!?](?:\s|$)/u.test(prose.text) ? start + 1 : start
}

export function extractAbstract(doc: ExtractedDoc, prepared: { blocks: Candidate[]; bodySize: number; titleBlock?: Candidate; breakJoins: BreakJoiner }, lang: Language): Abstract {
  const { blocks, bodySize, titleBlock, breakJoins } = prepared
  const { isHeading } = classifier(bodySize, titleBlock)
  const explicit: Array<{ text: string; lang: Language }> = []
  let active: { label: string; page: number; parts: string[]; inlineOpen: boolean; afterContents: boolean } | undefined
  let contentsPage = 0
  const finish = () => {
    const text = active?.parts.join('\n\n')
    if (text && active && (!active.afterContents || active.parts.some(part => !numberedEntry.test(part) &&
      /\p{L}[.!?。！？](?:\s|$)/u.test(part)))) explicit.push({ text, lang: abstractLanguage(text, active.label) })
    active = undefined
  }
  for (let index = 0; index < blocks.length; index++) {
    const item = blocks[index]
    const { block } = item
    let { text } = item
    if (block.kind === 'text' && contentsTitle.test(text)) {
      finish()
      contentsPage = block.page
      continue
    }
    let keywordLine = -1
    if (block.kind === 'text' && (active || abstractStart(text))) {
      keywordLine = block.lines.findIndex((line, index) => index > 0 && keywords(blockText({ ...block, lines: [line] }, false)))
      if (keywordLine >= 0) text = blockText({ ...block, lines: block.lines.slice(0, keywordLine) }, item.mono, breakJoins)
    }
    const start = block.kind === 'text' ? abstractStart(text) : undefined
    if (start) {
      finish()
      active = { label: start.label, page: block.page, parts: start.inline ? [start.inline] : [],
        inlineOpen: Boolean(start.inline) && !terminal.test(start.inline), afterContents: contentsPage === block.page && !start.inline }
      if (keywordLine >= 0) finish()
      else if (!start.inline && /^(?:abstract|영\s*문)/iu.test(start.label) && !active.afterContents) {
        index = translatedBylineEnd(blocks, index, bodySize)
      }
      continue
    }
    if (!active) continue
    if (block.page > active.page + 2 || abstractEnd(text) || block.kind === 'media' ||
      active.afterContents && !active.parts.length && numberedEntry.test(text)) {
      finish()
      continue
    }
    const height = doc.pages[block.page - 1].height
    const smallFooter = item.size < bodySize * 0.92 && block.bbox[1] > height * 0.72
    const runningHead = block.page > active.page && block.bbox[1] < height * 0.15 && item.size < bodySize &&
      block.lines.length === 1 && /(?:^\d+\s+\p{L}|\p{L}.*\s\d+$)/u.test(text) && text.length < 110
    if (item.numeric || abstractNote(text) || smallFooter || runningHead) continue
    if (isHeading(item) && !structured.test(text)) finish()
    else {
      const previous = active.parts.at(-1)
      if (previous && !structured.test(text) && (active.inlineOpen || continuesParagraph(previous, text))) {
        active.parts[active.parts.length - 1] = joinParagraph(previous, text, breakJoins)
      } else active.parts.push(text)
      active.inlineOpen = false
    }
    if (keywordLine >= 0) finish()
  }
  finish()
  const chosen = explicit.find(value => value.lang === lang) ?? explicit[0]
  if (chosen) return { abstract: chosen.text, abstract_kind: 'explicit' }

  if (titleBlock) {
    const front = blocks.slice(blocks.indexOf(titleBlock) + 1).filter(item => item.block.page <= 2).map(item => ({
      text: item.text, page: item.block.page,
      kind: item.block.kind === 'text' && (isHeading(item) || introduction.test(item.text)) ? 'heading' : item.block.kind,
      prose: item.size >= bodySize * 0.92 && item.block.lines.length >= 3,
    }))
    const inferred = firstPageAbstract(front)
    if (inferred) return { abstract: inferred, abstract_kind: 'inferred' }
  }
  return { abstract: null, abstract_kind: 'none' }
}
