import type { PaperSummary } from '@xpaper/shared'

export function bibliography(papers: PaperSummary[], format: 'bib' | 'json') {
  const entries = [...new Map(papers.map(paper => [paper.id, paper])).values()]
  if (format === 'json') return JSON.stringify(entries.map(paper => ({
    id: paper.citekey ?? 'xp-' + paper.id, type: 'article-journal', title: paper.title,
    author: paper.authors.map(literal => ({ literal })),
    issued: paper.year ? { 'date-parts': [[paper.year]] } : undefined,
    'container-title': paper.venue ?? undefined, DOI: paper.doi ?? undefined,
    URL: paper.arxiv_id ? 'https://arxiv.org/abs/' + encodeURIComponent(paper.arxiv_id) : undefined,
  })), null, 2) + '\n'

  const escaped: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }
  const escape = (value: string) => value.replace(/[\\{}%&#_$~^]/gu, char => escaped[char] ?? '\\' + char).replace(/\s+/gu, ' ')
  return entries.map(paper => {
    const fields = {
      title: paper.title, author: paper.authors.join(' and '), year: paper.year,
      journal: paper.venue, doi: paper.doi, eprint: paper.arxiv_id, archivePrefix: paper.arxiv_id && 'arXiv',
    }
    return '@article{' + (paper.citekey ?? 'xp-' + paper.id) + ',\n' +
      Object.entries(fields).filter(([, value]) => value).map(([field, value]) =>
        '  ' + field + ' = {' + escape(String(value)) + '}').join(',\n') + '\n}'
  }).join('\n\n') + '\n'
}

export function downloadText(text: string, filename: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
