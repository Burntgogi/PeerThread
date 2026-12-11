import type { PostMeta } from '@xpaper/shared'

const issueLabels = {
  unseen_seq: '에이전트에게 제공되지 않은 게시물 번호',
  wrong_page: '원문과 다른 PDF 쪽 번호',
  missing_page: 'PDF 쪽 번호 생략',
}

export function EvidenceNotice({ status, issues }: { status: PostMeta['evidence_status']; issues?: PostMeta['evidence_issues'] }) {
  if (status === 'valid') return null
  const message = {
    missing: '에이전트가 근거 게시물을 인용하지 않았습니다.',
    invalid: '인용한 게시물 번호 또는 PDF 쪽을 제공된 원문에서 확인할 수 없습니다.',
    stale: '재분석 전 원문을 인용한 답글입니다. 현재 게시물 번호가 다를 수 있습니다.',
    unchecked: '이전 답글입니다. 원문 인용 정보가 검증되지 않았습니다.',
  }[status ?? 'unchecked']
  return <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
    {status === 'invalid' && issues?.length ? issues.map(issue => issueLabels[issue]).join(' · ') : message}
  </p>
}
