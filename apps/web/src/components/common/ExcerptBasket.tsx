import { useState } from 'react'
import type { NoteEntry } from '@xpaper/shared'
import { loadExcerpts } from '../../lib/selectedExcerpts'
import { useExcerptBasket } from '../../lib/excerptBasket'
import { ExcerptExport } from './ExcerptExport'

export function ExcerptBasket({ loadAll }: { loadAll?: (context: boolean) => Promise<NoteEntry[]> }) {
  const [context, setContext] = useState(false)
  const [missing, setMissing] = useState<string[]>([])
  const { items, topic, setTopic, remove, clear, setRole } = useExcerptBasket()
  const [seminar, setSeminar] = useState(false)
  return <section aria-label="발췌 바구니" className="border-b border-zinc-200 dark:border-zinc-800">
    <div className="space-y-2 px-4 pt-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold">발췌 바구니 <span role="status">{items.length}개 선택</span></h2>
        {items.length > 0 && <button type="button" onClick={clear} className="text-xs text-sky-600">선택 비우기</button>}
      </div>
      {items.length > 0 && <>
        <label className="flex flex-wrap items-center gap-2 text-xs">
          주제 제목
          <input maxLength={160} value={topic} onChange={event => setTopic(event.currentTarget.value)}
            className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700" />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={seminar} onChange={event => setSeminar(event.currentTarget.checked)} /> 세미나 역할 지정
        </label>
        <ol className="max-h-48 list-decimal space-y-1 overflow-auto pl-5 text-xs">
          {items.map(item => <li key={item.key}>
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words">{item.label}
                {missing.includes(item.key) && <span className="ml-2 text-amber-700 dark:text-amber-300">기록 변경 또는 삭제</span>}
              </span>
              <button type="button" aria-label={item.label + ' 제거'} onClick={() => remove(item.key)}
                className="shrink-0 text-sky-600">제거</button>
            </div>
            {seminar && <select aria-label={item.label + ' 세미나 역할'} value={item.role ?? ''}
              onChange={event => setRole(item.key, event.currentTarget.value)} className="mt-1 rounded border border-zinc-300 bg-transparent">
              <option value="">역할 미지정</option>
              {['주장', '근거', '반론', '질문'].map(role => <option key={role}>{role}</option>)}
            </select>}
          </li>)}
        </ol>
      </>}
    </div>
    <ExcerptExport selected={items.length} all={!!loadAll} disabled={!items.length && !loadAll}
      seminarRoles={seminar ? Object.fromEntries(items.map(item => [item.key, item.role ?? ''])) : undefined}
      context={context} onContext={setContext} topic={items.length ? topic : undefined}
      load={async () => {
        if (!items.length) return loadAll?.(context) ?? []
        const result = await loadExcerpts(items.map(item => item.key), context, true)
        setMissing(result.missing)
        return result
      }} />
  </section>
}
