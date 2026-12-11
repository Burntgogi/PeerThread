import { charLen } from '@xpaper/shared'
import type { Candidate } from './types.ts'

const headingName = /^(abstract|introduction|related work|methods?|methodology|experiments?|results(?: and discussion)?|discussion|conclusions?|references|bibliography|appendix(?:\b.*)?|acknowledg[e]?ments?|초록|서론|관련 연구|연구 방법|실험|결과|고찰|결론|참고\s?문헌|사사|감사의 글|부록(?:\s.*)?)(?:\s*\([\p{L} ]{2,30}\))?$/iu
const headingNumber = /^(?:\d+(?:\.\d+)*\.?|[IVX]+\.|[A-Z](?:\.\d+)*\.?)\s+["'‘“「(]?\p{L}/u
export const appendixTitle = /^(?:appendix\b|부록|[A-Z](?:\.\d+)*\.\s+\p{L})/iu
const keywordLabel = /^(?:핵심어|주제어|키워드|keywords?|key\s?words|index terms)\s*[:：]?$/iu
export const listItem = /^(?:[•▪◦–-]|\([a-z\d]+\)|(?!19\d\d\)|20\d\d\))\d+\))\s+/iu
const algoStart = /^Algorithm\s+\d+(?:[.:]|\s+\p{Lu})/u
export const algoLine = /^(?:(?:Require|Ensure|Input|Output)\s*:|\/\/|\d+:\s*|(?:for|while|if|elif|else|end|return|Update|Initialize|Compute|Retrieve|Construct|Extract|Disable|Generate)\b)/u
const mathSymbolRe = /[=∈∉∀∃≤≥≠≈∼∝±×÷∑∏∫√∂∇∞∥⊥⊤ℓα-ωΑ-ΩϕφθλτβγδεζηικμνξπρστυψχΓΔΘΛΞΠΣΥΦΨΩ←→↔⇐⇒⇔⌊⌋⌈⌉⟨⟩]/u
const mathStartRe = /^[=+\-−±×÷≤≥≠≈∼∈←→|]/u
const templateLineRe = /^[^:\n]{1,40}:\s*\{[^}\n]+\}\s*$/u

// Isolated tick values, numeric cells and unit labels have no prose content.
export function measurement(value: string) {
  const stripped = value.replace(/(?:[kmgtep]i?b(?:\/s)?|[kmg]|[numμµ]?s|sec|[kmg]?hz|[kmgpt]?flops|fps|tok\/s|[mk]?g|[cmk]?m|[mk]?w|db)\b/giu, '')
  return /^[\d\s.,%±×x+\-−–()[\]/:≈<>≤≥]*$/iu.test(stripped)
}

export function sectionLine(value: string, styled: boolean, acceptShortNumber = false) {
  const numbered = styled || (acceptShortNumber && value.length < 24 && !/^[A-Z] /u.test(value))
  return headingName.test(value) || numbered && headingNumber.test(value)
}

export function classifier(bodySize: number, titleBlock?: Candidate) {
  const isHeading = (candidate: Candidate) => {
    if (candidate.block.kind === 'media') return false
    if (candidate === titleBlock) return true
    const cStyled = candidate.size >= 1.08 * bodySize || candidate.spans.some(span => span.bold)
    const cNumbered = /^(?:\d+(?:\.\d+)*\.?|[A-Z]\.)\s+\p{Lu}/u.test(candidate.text) &&
      candidate.block.lines.length === 1 && candidate.text.length < 90 && !/[.!?。]$/u.test(candidate.text)
    // "1. Efficiency: we ..." is a list item; "3. ‘기계 신부’의 귀환: ..." set larger than the body is a heading.
    return (!/^\d+[.)]\s+[^:]+:\s/u.test(candidate.text) || candidate.size >= 1.15 * bodySize) && candidate.block.lines.length <= 2 && candidate.text.length <= 140 &&
      (sectionLine(candidate.text, cStyled) || cNumbered || subheading(candidate))
  }
  // "1) 행성적 인프라로서 AI 제국" set wholly in bold or larger type is a subsection, not a list item or footnote.
  const subheading = (candidate: Candidate) => {
    if (candidate.block.lines.length !== 1 || charLen(candidate.text) > 80 || !/^\d+\)\s+\S/u.test(candidate.text) ||
      /[.!?。]$/u.test(candidate.text)) return false
    const boldChars = candidate.spans.filter(span => span.bold).reduce((sum, span) => sum + span.text.length, 0)
    return candidate.size >= 1.08 * bodySize || boldChars >= candidate.text.length * 0.6
  }
  const isRunInHeading = (candidate: Candidate) => {
    if (candidate.block.kind !== 'text' || candidate.mono || candidate.numeric || candidate.block.lines.length !== 1) return false
    if (keywordLabel.test(candidate.text)) return true
    if (!/[^.]\.$/u.test(candidate.text) || charLen(candidate.text) > 60 || listItem.test(candidate.text)) return false
    const boldChars = candidate.spans.filter(span => span.bold).reduce((sum, span) => sum + span.text.length, 0)
    return boldChars > 0 && boldChars >= candidate.text.length * 0.5
  }
  const isMathFragment = (candidate: Candidate) => {
    if (candidate.block.kind !== 'text' || candidate.mono || candidate.numeric || isHeading(candidate)) return false
    const value = candidate.text
    if (!value || charLen(value) >= 25 || listItem.test(value) || templateLineRe.test(value)) return false
    const compactLen = value.replace(/\s+/gu, '').length
    if (!compactLen) return false
    const mathSpanChars = candidate.spans.filter(span => span.math).reduce((sum, span) => sum + span.text.replace(/\s+/gu, '').length, 0)
    if (mathSpanChars >= compactLen * 0.5) return true
    const tokens = value.split(/\s+/u).filter(Boolean)
    const proseWords = tokens.filter(token => /^[A-Z]?[a-z]{3,}[.,;:!?]?$/u.test(token) || /\p{Script=Hangul}{2,}/u.test(token))
    if (mathSymbolRe.test(value) && (mathStartRe.test(value) || proseWords.length <= 1 || proseWords.length < tokens.length / 2)) return true
    return proseWords.length === 0 && !/[.!?。]$/u.test(value) && !/^\p{Lu}\p{Ll}+$/u.test(value)
  }
  const isAlgoRegionStart = (candidate: Candidate) =>
    candidate.block.kind === 'text' && candidate.block.lines.length <= 2 && candidate.text.length <= 160 && algoStart.test(candidate.text)
  const isTemplateLine = (candidate: Candidate) =>
    candidate.block.kind === 'text' && !candidate.mono && !candidate.numeric && !isHeading(candidate) &&
    candidate.block.lines.length === 1 && charLen(candidate.text) <= 80 && templateLineRe.test(candidate.text)
  return { isHeading, isAlgoRegionStart, isMathFragment, isRunInHeading, isTemplateLine }
}
