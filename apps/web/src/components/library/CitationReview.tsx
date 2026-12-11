import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NoteEntry } from '@xpaper/shared'
import { api, formatApiError, pdfPageUrl } from '../../lib/api'
import { renderMediaImage } from '../../lib/pdfRenderer'
import { Modal } from '../common/Modal'
import { PdfImage } from '../post/PdfImage'

export function CitationReview({ note, onClose }: { note: NoteEntry; onClose: () => void }) {
  const first = note.page!
  const [page, setPage] = useState(first)
  const [quote, setQuote] = useState(note.citation_review?.quote ?? note.quote)
  const [end, setEnd] = useState(String(note.citation_review?.end_page ?? first))
  const client = useQueryClient()
  const image = useQuery({
    queryKey: ['citationPdfPage', note.paper.id, page],
    queryFn: () => renderMediaImage({ paperId: note.paper.id, mode: 'page', targetCssWidth: 660,
      media: { type: 'figure', display: 'page', bbox: null, page, label: null, caption: null, alt_text: '' },
    }),
    gcTime: 0,
  })
  const save = useMutation({
    mutationFn: (review: { quote: string; end_page: number } | null) => api.request('reviewCitation', {
      body: { key: note.key, token: note.review_token!, review },
    }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['notes'] }),
        client.invalidateQueries({ queryKey: ['likes'] }),
      ])
      onClose()
    },
  })
  const endPage = Number(end)
  const validEnd = Number.isInteger(endPage) && endPage >= first && endPage <= (note.pdf_page_count ?? first)
  return <Modal label="인용 원문 대조" className="overflow-y-auto bg-black/50 p-3 sm:p-6" onClose={() => { if (!save.isPending) onClose() }}>
    <form className="mx-auto max-w-5xl space-y-4 rounded-xl bg-white p-4 dark:bg-zinc-950"
      onSubmit={event => {
        event.preventDefault()
        if (validEnd && quote.trim()) save.mutate({ quote, end_page: endPage })
      }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">인용 원문 대조</h2>
        <button type="button" disabled={save.isPending} onClick={onClose} className="text-sm font-semibold">닫기</button>
      </div>
      <p className="break-words text-sm">{note.paper.title} · PDF {first}쪽{note.page_label && ' · 인쇄 ' + note.page_label + '쪽'}</p>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <label className="block text-sm font-semibold">직접인용 문구
            <textarea value={quote} onChange={event => setQuote(event.currentTarget.value)} required maxLength={6000} rows={4}
              className="mt-1 w-full rounded-md border p-2 dark:border-zinc-700 dark:bg-black" />
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">마지막 PDF 쪽
            <input type="number" value={end} onChange={event => setEnd(event.currentTarget.value)} required
              min={first} max={note.pdf_page_count ?? first} className="w-24 rounded-md border p-1 dark:border-zinc-700 dark:bg-black" />
          </label>
          {save.error && <p role="alert" className="text-sm text-rose-600">{formatApiError(save.error)}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!validEnd || !quote.trim() || save.isPending}
              className="rounded-full bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">대조 완료 저장</button>
            {note.citation_review && <button type="button" disabled={save.isPending} onClick={() => save.mutate(null)}
              className="text-sm text-rose-600">대조 기록 지우기</button>}
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>이전 쪽</button>
            <span role="status">PDF {page}쪽</span>
            <button type="button" disabled={page >= (note.pdf_page_count ?? first)} onClick={() => setPage(page + 1)}>다음 쪽</button>
            <a href={pdfPageUrl(note.paper.id, page)} target="_blank" rel="noopener noreferrer" className="text-sky-700 dark:text-sky-400">PDF 열기</a>
          </div>
          {image.isPending && <p role="status" className="text-sm">원본 PDF를 불러오는 중…</p>}
          {image.error && <p role="alert" className="text-sm text-rose-600">쪽을 표시할 수 없습니다. PDF 열기로 확인해 주세요.</p>}
          {image.data && <div tabIndex={0} role="region" aria-label="원본 PDF 이미지 스크롤"
            className="max-h-[48dvh] overflow-auto rounded-md border bg-white dark:border-zinc-700">
            <PdfImage blob={image.data.blob} alt={`원본 PDF ${page}쪽`} className="block h-auto w-full" />
          </div>}
        </div>
      </div>
    </form>
  </Modal>
}
