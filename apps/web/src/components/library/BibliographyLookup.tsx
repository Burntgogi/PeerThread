import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ApiError, type BibliographicRecord } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'

export function BibliographyLookup({ onApply }: {
  onApply: (record: BibliographicRecord, form: HTMLFormElement | null) => void
}) {
  const [identifier, setIdentifier] = useState('')
  const [applied, setApplied] = useState(false)
  const lookup = useMutation({
    mutationFn: async () => (await api.request('lookupBibliography', { body: { identifier: identifier.trim() } })).data,
  })
  const record = lookup.data
  const missingDoi = lookup.error instanceof ApiError && lookup.error.code === 'crossref_missing' &&
    typeof lookup.error.details.doi === 'string' ? lookup.error.details.doi : null
  const [prefix, ...suffix] = missingDoi?.split('/') ?? []
  const resolver = missingDoi && 'https://doi.org/' + (suffix.some(part => part === '.' || part === '..')
    ? encodeURIComponent(missingDoi) : [prefix, ...suffix].map(encodeURIComponent).join('/'))
  return <details className="space-y-2 rounded-lg border border-zinc-200 p-2 text-sm dark:border-zinc-800">
    <summary className="cursor-pointer font-semibold">DOI·arXiv 서지 조회</summary>
    <p className="text-xs text-zinc-600 dark:text-zinc-300">조회할 때 입력한 식별자가 Crossref 또는 arXiv에 전송됩니다.</p>
    <label className="block text-xs">DOI·arXiv 식별자 또는 주소
      <input value={identifier} maxLength={512} onChange={event => {
        setIdentifier(event.currentTarget.value)
        setApplied(false)
        lookup.reset()
      }} disabled={lookup.isPending} className="mt-1 block w-full rounded-md border p-2 dark:border-zinc-700 dark:bg-black" />
    </label>
    <button type="button" disabled={!identifier.trim() || lookup.isPending}
      onClick={() => { setApplied(false); lookup.mutate() }}
      className="font-semibold text-sky-700 disabled:opacity-50 dark:text-sky-400">
      {lookup.isPending ? '조회 중…' : '서지 조회'}
    </button>
    {lookup.error && <p role="alert" className="text-rose-600">{formatApiError(lookup.error)}</p>}
    {missingDoi && resolver && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <a href={resolver} target="_blank" rel="noopener noreferrer" className="font-semibold underline">DOI 원문 열기 (새 탭)</a>
      <button type="button" className="font-semibold underline" onClick={event => {
        const field = event.currentTarget.form?.elements.namedItem('doi')
        if (field instanceof HTMLInputElement) {
          if (!field.value.trim()) field.value = missingDoi
          field.focus()
        }
      }}>DOI 입력란으로 이동</button>
    </div>}
    {record && <div role="status" className="space-y-1 break-words border-t pt-2 dark:border-zinc-700">
      <p className="font-semibold">{record.title}</p>
      <p>{[record.authors.join(', '), record.year, record.venue, record.doi, record.arxiv_id].filter(Boolean).join(' · ')}</p>
      <p className="text-xs">{record.source === 'crossref' ? 'Crossref' : 'arXiv'}</p>
      <button type="button" disabled={applied} className="font-semibold text-sky-700 disabled:opacity-50 dark:text-sky-400"
        onClick={event => { onApply(record, event.currentTarget.form); setApplied(true) }}>빈 서지 항목에 반영</button>
      {applied && <p className="text-xs">저장을 누르기 전에 입력란을 확인하세요.</p>}
    </div>}
  </details>
}
