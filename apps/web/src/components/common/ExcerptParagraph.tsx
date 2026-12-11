import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { selectedExcerpts } from '../../lib/selectedExcerpts'
import { formatApiError } from '../../lib/api'

export function ExcerptParagraph({ entryKey }: { entryKey: string }) {
  const [open, setOpen] = useState(false)
  const result = useQuery({
    queryKey: ['notes', 'paragraph', entryKey],
    queryFn: async () => (await selectedExcerpts([entryKey], true))[0].paragraph ?? null,
    enabled: open,
  })
  return <div className="text-xs">
    <button type="button" aria-expanded={open} className="font-semibold text-sky-600" onClick={() => setOpen(!open)}>
      {open ? '문단 접기' : '같은 문단 펼치기'}
    </button>
    {open && <p className="my-2 whitespace-pre-wrap text-sm">{result.isPending ? '불러오는 중…' :
      result.isError ? formatApiError(result.error) : result.data?.text}</p>}
  </div>
}
