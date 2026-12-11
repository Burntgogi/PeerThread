import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Source } from '@xpaper/shared'
import { renderMediaImage } from '../../lib/pdfRenderer'
import { pdfPageUrl } from '../../lib/api'
import { PdfImage } from './PdfImage'

export function FormulaSource({ paperId, source }: { paperId: number; source: Source }) {
  const [expanded, setExpanded] = useState(false)
  return <div className="mt-2 text-xs" onClick={event => event.stopPropagation()}>
    <button type="button" aria-expanded={expanded} className="font-semibold text-sky-600" onClick={() => setExpanded(!expanded)}>
      {expanded ? '원문 영역 접기' : '수식 원문 영역 보기'}
    </button>
    {expanded && <FormulaImage paperId={paperId} source={source} />}
  </div>
}

function FormulaImage({ paperId, source }: { paperId: number; source: Source }) {
  const result = useQuery({
    queryKey: ['formulaSource', paperId, source.page, source.bbox],
    queryFn: () => renderMediaImage({ paperId, media: {
      type: 'equation', display: 'crop', page: source.page, bbox: source.bbox, label: null, caption: null, alt_text: '',
    } }),
    gcTime: 0, retry: false,
  })
  if (result.isPending) return <p role="status">원문 영역을 불러오는 중…</p>
  if (result.isError) return <a href={pdfPageUrl(paperId, source.page)} target="_blank" rel="noreferrer" className="underline">원본 PDF {source.page}쪽 열기</a>
  return <PdfImage className="mt-1 max-w-full rounded bg-white" blob={result.data.blob} alt={`PDF ${source.page}쪽 수식이 포함된 원문 영역`} />
}
