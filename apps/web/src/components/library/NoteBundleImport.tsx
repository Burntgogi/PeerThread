import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { NoteExchange, type RouteResponse } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'

const matchLabels = { matched: '연결 가능', already_present: '이미 있음', unmatched: '연결할 원문 없음', ambiguous: '같은 구절이 여러 곳에 있음' }

export function NoteBundleImport() {
  const [preview, setPreview] = useState<{ bundle: NoteExchange; result: RouteResponse<'importExcerpts', 200> } | null>(null)
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (input: { file: File } | { bundle: NoteExchange; confirm: string }) => {
      if ('file' in input) {
        if (input.file.size > 240 * 1024) throw new Error('공유 파일은 240 KiB까지 읽을 수 있습니다.')
        const bundle = NoteExchange.parse(JSON.parse(await input.file.text()))
        const { data: result } = await api.request('importExcerpts', { body: { bundle } })
        return { bundle, result, confirmed: false }
      }
      const { data: result } = await api.request('importExcerpts', { body: input })
      return { bundle: input.bundle, result, confirmed: true }
    },
    onSuccess: ({ bundle, result, confirmed }) => {
      if (confirmed) {
        setPreview(null)
        for (const key of ['notes', 'papers', 'paper', 'thread', 'timeline', 'search'])
          void client.invalidateQueries({ queryKey: [key] })
      } else setPreview({ bundle, result })
    },
  })
  return <details className="space-y-2 border-b border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800">
    <summary className="cursor-pointer font-semibold">공유 발췌 파일 가져오기</summary>
    <input type="file" accept=".json,application/json" aria-label="공유 발췌 파일"
      disabled={mutation.isPending} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) {
          setPreview(null)
          mutation.mutate({ file })
        }
      }} />
    {mutation.isPending && <p role="status">공유 파일을 확인하는 중…</p>}
    {mutation.error && <p role="alert">{formatApiError(mutation.error, '공유 발췌 파일을 읽을 수 없습니다.')}</p>}
    {mutation.data?.confirmed && <p role="status">{mutation.data.result.applied}개를 내 메모에 추가했습니다.</p>}
    {preview && <>
      <ul className="max-h-60 space-y-1 overflow-auto text-xs">
        {preview.result.matches.map(item => <li key={item.index}>
          {matchLabels[item.status]}{item.seq && ' · #' + item.seq} · {preview.bundle.items[item.index].quote}
        </li>)}
      </ul>
      <button type="button" className="font-semibold text-sky-600 disabled:opacity-40"
        disabled={mutation.isPending || !preview.result.matches.some(item => item.status === 'matched')}
        onClick={() => mutation.mutate({ bundle: preview.bundle, confirm: preview.result.token })}>연결 가능한 발췌만 가져오기</button>
    </>}
  </details>
}
