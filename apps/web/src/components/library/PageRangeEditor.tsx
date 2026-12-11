import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PageRange, Paper } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'
import { Modal } from '../common/Modal'

const inputClass = 'mt-1 block w-full rounded-md border px-2 py-1 dark:border-zinc-700 dark:bg-black'

export function PageRangeEditor({ paper, onClose }: { paper: Paper; onClose: () => void }) {
  const [ranges, setRanges] = useState(paper.page_ranges ?? [])
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: () => api.request('patchPaper', { params: { id: String(paper.id) }, body: { page_ranges: ranges } }),
    onSuccess: async () => {
      await Promise.all([
        ...['papers', 'notes', 'likes', 'post', 'thread', 'search'].map(key => client.invalidateQueries({ queryKey: [key] })),
        ...['paper', 'timeline', 'around'].map(key => client.invalidateQueries({ queryKey: [key, paper.id] })),
      ])
      onClose()
    },
  })
  const setRange = (index: number, values: Partial<PageRange>) =>
    setRanges(current => current.map((range, i) => index === i ? { ...range, ...values } : range))
  const usedUntil = Math.max(0, ...ranges.map(range => range.end_page))
  return <Modal label="인쇄 쪽 보정" className="overflow-y-auto bg-black/50 p-3 sm:p-6" onClose={() => { if (!save.isPending) onClose() }}>
    <form className="mx-auto max-w-xl space-y-4 rounded-xl bg-white p-4 dark:bg-zinc-950" onSubmit={event => {
      event.preventDefault()
      save.mutate()
    }}>
      <h2 className="text-base font-bold">인쇄 쪽 보정</h2>
      <p className="break-words text-sm font-semibold">{paper.title}</p>
      <p className="text-sm text-zinc-600 dark:text-zinc-300">보정할 PDF 구간과 그 구간의 첫 인쇄 번호를 입력하세요. 나머지 쪽은 자동 추출값을 사용합니다.</p>
      {ranges.map((range, index) => <fieldset key={index} className="grid min-w-0 grid-cols-2 gap-2 rounded-md border p-3 text-xs dark:border-zinc-700">
        <legend className="px-1 font-semibold">구간 {index + 1}</legend>
        {([['start_page', '첫 PDF 쪽'], ['end_page', '마지막 PDF 쪽'], ['start_number', '첫 인쇄 번호']] as const).map(([key, label]) =>
          <label key={key} className="min-w-0">{label}<input type="number" value={range[key] || ''} min={1}
            id={key === 'start_page' ? `page-range-${paper.id}-${index}` : undefined}
            max={key === 'start_number' ? (range.style === 'roman' ? 3999 : 99999) : paper.page_count}
            required className={inputClass} onChange={event => setRange(index, { [key]: Number(event.currentTarget.value) })} /></label>)}
        <label className="min-w-0">번호 형식<select value={range.style} className={inputClass}
          onChange={event => setRange(index, { style: event.currentTarget.value === 'roman' ? 'roman' : 'decimal' })}>
          <option value="decimal">숫자 (1, 2, 3)</option><option value="roman">로마자 (i, ii, iii)</option>
        </select></label>
        <button type="button" className="col-span-2 justify-self-end text-rose-600" aria-label={`구간 ${index + 1} 지우기`}
          onClick={() => setRanges(current => current.filter((_, i) => i !== index))}>구간 지우기</button>
      </fieldset>)}
      {save.error && <p role="alert" className="text-sm text-rose-600">{formatApiError(save.error)}</p>}
      <div className="flex flex-wrap justify-end gap-3 text-sm">
        <button type="button" disabled={save.isPending || ranges.length >= 24} className="mr-auto font-semibold text-sky-700 dark:text-sky-400"
          onClick={() => {
            const start = Math.min(paper.page_count, usedUntil + 1)
            setRanges(current => [...current, { start_page: start, end_page: start, start_number: 1, style: 'decimal' }])
            requestAnimationFrame(() => document.getElementById(`page-range-${paper.id}-${ranges.length}`)?.focus())
          }}>구간 추가</button>
        <button type="button" disabled={save.isPending} onClick={onClose}>취소</button>
        <button type="submit" disabled={save.isPending} className="rounded-full bg-sky-700 px-4 py-1.5 font-semibold text-white">보정 저장</button>
      </div>
    </form>
  </Modal>
}
