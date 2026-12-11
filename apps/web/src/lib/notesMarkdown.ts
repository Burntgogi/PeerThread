import type { NoteEntry } from '@xpaper/shared'
import { downloadText } from './bibliography'

const blockquote = (text: string) => text.split(/\r?\n/u).map(line => '> ' + line).join('\n')

export function notesMarkdown(notes: NoteEntry[], origin: string, withContext: boolean,
  options?: { topic?: string; missing?: number; exportedAt?: Date; pandoc?: boolean; seminarRoles?: Record<string, string> }): string {
  const flat = options?.topic !== undefined
  const papers = new Map<number, NoteEntry[]>()
  for (const note of notes) {
    const group = papers.get(note.paper.id)
    if (group) group.push(note)
    else papers.set(note.paper.id, [note])
  }
  const topic = options?.topic?.replace(/\s+/gu, ' ').trim()
  const parts = ['# ' + (topic || '논문 발췌')]
  if (notes.some(note => note.provenance)) {
    const date = options?.exportedAt ?? new Date()
    parts.push('내보낸 시각 ' + date.toISOString())
  }
  if (options?.missing) parts.push('현재 찾을 수 없어 제외한 발췌 ' + options.missing + '개')
  const writtenParagraphs = new Set<string>()
  for (const group of flat ? [notes] : papers.values()) {
    if (!group.length) continue
    const paper = group[0].paper
    if (!flat) {
      parts.push('## ' + paper.title)
      const metadata = [paper.authors.join(', '), paper.year, paper.venue, paper.doi && 'DOI ' + paper.doi, paper.arxiv_id && 'arXiv ' + paper.arxiv_id]
      const bibliography = metadata.filter(Boolean).join(' · ')
      if (bibliography) parts.push(bibliography)
      group.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || a.created_at.localeCompare(b.created_at))
    }
    for (const note of group) {
      const paper = note.paper
      const review = note.citation_review
      const spansPages = !!review && review.end_page !== note.page
      const printed = spansPages ? review.printed_range : note.page_label
      const pdfPages = spansPages ? note.page + '–' + review.end_page : note.page
      const location = [note.seq && '#' + note.seq, printed && '인쇄 ' + printed + '쪽', pdfPages && (spansPages ? 'PDF pp.' : 'PDF p.') + pdfPages,
        (!note.seq || note.provenance?.location === 'unconfirmed') && '원문 위치 미확인'].filter(Boolean).join(' · ')
      const source = note.source_post_id ? '/posts/' + note.source_post_id : note.seq ? '/papers/' + paper.id + '?seq=' + note.seq : null
      const linked = source && note.provenance?.location !== 'unconfirmed'
      const role = options?.seminarRoles?.[note.key]
      parts.push((flat ? '## ' + (role ? role + ' · ' : '') + paper.title + ' · ' : '### ') +
        (linked ? '[' + location + '](' + origin + source + ')' : location))
      if (flat) {
        parts.push([paper.authors.join(', ') || '저자 미입력', paper.year ?? '연도 미입력', paper.venue,
          paper.doi && 'DOI ' + paper.doi, paper.arxiv_id && 'arXiv ' + paper.arxiv_id].filter(Boolean).join(' · '))
      }
      if (options?.pandoc && paper.citekey) {
        const page = (review || note.provenance?.location !== 'unconfirmed') && printed
        parts.push('[@' + paper.citekey + (page ? (spansPages ? ', pp. ' : ', p. ') + page.replace(/[\[\]\n]/gu, '') : '') + ']')
      }
      const provenance = note.provenance
      if (provenance) parts.push([
        'PDF SHA-256 ' + provenance.pdf_sha256,
        '분석 회차 ' + (provenance.revision ?? '미확인'),
        provenance.pdf_available ? 'PDF 보관 중' : 'PDF 없음',
        provenance.location === 'linked' ? '원문 카드 연결됨' : '원문 위치 미확인',
        review ? '직접인용 대조 완료' : '재구성 원문 · 직접 인용 전 PDF 대조 필요',
      ].join(' · '))
      parts.push(blockquote(review?.quote ?? ((note.cut_before ? '… ' : '') + note.quote + (note.cut_after ? ' …' : ''))))
      const context = withContext ? note.paragraph : undefined
      const paragraphKey = paper.id + '/' + context?.first_seq
      if (context && !writtenParagraphs.has(paragraphKey)) {
        writtenParagraphs.add(paragraphKey)
        if (context.text !== note.quote) {
          parts.push('같은 문단 (#' + context.first_seq + '–#' + context.last_seq + ')\n\n' + blockquote(context.text))
        }
      }
      if (note.liked_reply) parts.push((note.liked_reply.author_type === 'agent' ? '에이전트 답글' : '답글') + '\n\n' + blockquote(note.liked_reply.text))
      if (note.text) parts.push(flat ? '내 메모\n\n' + note.text : note.text)
    }
  }
  return parts.join('\n\n') + '\n'
}

export function downloadNotes(text: string) {
  downloadText(text, 'xpaper-excerpts.md', 'text/markdown')
}
