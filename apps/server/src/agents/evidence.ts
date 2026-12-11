import { postReferences, type PostMeta } from '@xpaper/shared'

type Evidence = NonNullable<PostMeta['evidence']>
type Issue = NonNullable<PostMeta['evidence_issues']>[number]
export type EvidenceCheck = { evidence: Evidence; evidence_status: 'valid' | 'invalid' | 'missing'; evidence_issues?: Issue[] }

export function replyReferences(text: string) {
  return postReferences(text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/gu, ' '))
}

// Compare with the sources actually sent in the prompt or returned by tools.
// A real but unrelated post in the same paper is insufficient.
export function checkReplyEvidence(text: string, seen: ReadonlyMap<number, number | null>): EvidenceCheck {
  const evidence: Evidence = []
  const issues = new Set<Issue>()
  for (const { seq, page: citedPage } of replyReferences(text)) {
    const page = seen.get(seq)
    if (page === undefined) issues.add('unseen_seq')
    else if (citedPage === null && page !== null) issues.add('missing_page')
    else if (citedPage !== page) issues.add('wrong_page')
    else if (!evidence.some(item => item.seq === seq)) evidence.push({ seq, page })
  }
  if (issues.size) return { evidence, evidence_status: 'invalid', evidence_issues: [...issues] }
  return { evidence, evidence_status: evidence.length ? 'valid' : 'missing' }
}
