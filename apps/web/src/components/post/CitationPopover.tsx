import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { BookOpen, X } from 'lucide-react'
import { api, formatApiError } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { useSaveReference } from '../../lib/useSaveReference'

interface CitationPopoverProps {
  paperId: number
  label: string
  refId: number | null
  onClose: () => void
}

export function CitationPopover({ paperId, label, refId, onClose }: CitationPopoverProps) {
  const save = useSaveReference(paperId)
  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.reference(paperId, refId ?? -1),
    queryFn: async () =>
      (await api.request('reference', { params: { id: String(paperId), ref_id: String(refId!) } }))
        .data,
    enabled: refId !== null,
  })

  return (
    <div
      className="mt-2 rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-zinc-800 shadow-sm dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-zinc-200"
      onClick={e => e.stopPropagation()}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-300">
          <BookOpen className="h-3.5 w-3.5" />
          참고문헌 [{label}]
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="참고문헌 닫기"
          className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {refId === null ? (
        <p className="text-zinc-500 dark:text-zinc-400">연결된 참고문헌 항목을 찾지 못했습니다.</p>
      ) : isLoading ? (
        <p className="text-zinc-500">불러오는 중…</p>
      ) : isError || !data ? (
        <p className="text-rose-600 dark:text-rose-400">참고문헌을 불러오지 못했습니다.</p>
      ) : (
        <>
          <p className="leading-relaxed">{data.text}</p>
          <button type="button" aria-pressed={Boolean(data.saved)} disabled={save.isPending}
            className="mt-2 mr-3 rounded-full border border-sky-300 px-2.5 py-1 font-semibold text-sky-700 dark:border-sky-800 dark:text-sky-300"
            onClick={() => save.mutate({ text: data.text, saved: !data.saved })}>
            {data.saved ? '읽을 목록에서 빼기' : '읽을 목록에 추가'}
          </button>
        </>
      )}
      {save.error && <p role="alert" className="mt-1 text-rose-600">{formatApiError(save.error)}</p>}
      <Link className="mt-2 inline-block font-medium text-sky-600" to={`/papers/${paperId}/references`}>참고문헌 · 읽을 목록</Link>
    </div>
  )
}
