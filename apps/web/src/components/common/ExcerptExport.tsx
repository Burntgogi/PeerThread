import { useState } from 'react'
import { NoteExchange, type NoteEntry } from '@xpaper/shared'
import { downloadNotes, notesMarkdown } from '../../lib/notesMarkdown'
import { formatApiError } from '../../lib/api'
import { useUiStore } from '../../lib/uiStore'
import { bibliography, downloadText } from '../../lib/bibliography'

interface Props {
  selected: number
  all?: boolean
  disabled: boolean
  context: boolean
  onContext: (value: boolean) => void
  load: () => NoteEntry[] | Promise<NoteEntry[] | { items: NoteEntry[]; missing: string[] }>
  topic?: string
  seminarRoles?: Record<string, string>
}

export function ExcerptExport({ selected, all, disabled, context, onContext, load, topic, seminarRoles }: Props) {
  const [busy, setBusy] = useState(false)
  const [pandoc, setPandoc] = useState(false)
  const [missingCount, setMissingCount] = useState(0)
  const [exportStatus, setExportStatus] = useState('')
  const scope = selected ? '선택 ' + selected + '개' : all ? '검색 결과 전체' : '선택한 발췌'
  async function save(format: 'copy' | 'md' | 'bib' | 'json' | 'bundle') {
    setBusy(true)
    setExportStatus('')
    try {
      const result = await load()
      const entries = Array.isArray(result) ? result : result.items
      const missing = Array.isArray(result) ? 0 : result.missing.length
      setMissingCount(missing)
      if (!entries.length) return
      if (format === 'bundle') {
        const bundle = NoteExchange.parse({ format: 'xpaper-notes-1', items: entries.map(item => ({
          pdf_sha256: item.provenance?.pdf_sha256, page: item.page, quote: item.quote, note: item.text,
        })) })
        const data = JSON.stringify(bundle)
        if (new TextEncoder().encode(data).length > 240 * 1024) {
          useUiStore.getState().pushToast('공유 파일이 큽니다. 바구니의 항목을 줄여 주세요.', 'error')
          return
        }
        downloadText(data, 'xpaper-notes.json', 'application/json')
        return
      }
      if (format === 'bib' || format === 'json') {
        downloadText(bibliography(entries.map(item => item.paper), format), format === 'bib' ? 'xpaper.bib' : 'xpaper.csl.json')
        return
      }
      const text = notesMarkdown(entries, window.location.origin, context, {
        topic, missing, pandoc, seminarRoles,
      })
      if (format === 'copy') {
        await navigator.clipboard.writeText(text)
        useUiStore.getState().pushToast(entries.length + '개 발췌를 복사했습니다.', 'success')
      } else {
        downloadNotes(text)
        setExportStatus('Markdown 파일을 준비했습니다.')
      }
    } catch (error) {
      useUiStore.getState().pushToast(formatApiError(error, '발췌를 내보내지 못했습니다.'), 'error')
    } finally {
      setBusy(false)
    }
  }
  return <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 px-4 py-2 text-xs dark:border-zinc-800">
    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={context}
      onChange={e => onContext(e.target.checked)} /> 같은 문단 포함</label>
    {topic === undefined && <span>{scope}</span>}
    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={pandoc}
      onChange={e => setPandoc(e.target.checked)} /> Pandoc 인용</label>
    <button type="button" disabled={busy || disabled} onClick={() => void save('copy')}
      className="font-semibold text-sky-600 disabled:opacity-40">Markdown 복사</button>
    <button type="button" disabled={disabled} aria-disabled={busy || disabled} onClick={() => { if (!busy) void save('md') }}
      className="font-semibold text-sky-600 aria-disabled:opacity-40">.md 다운로드</button>
    <button type="button" disabled={busy || disabled} onClick={() => void save('bib')} className="font-semibold text-sky-600 disabled:opacity-40">BibTeX</button>
    <button type="button" disabled={busy || disabled} onClick={() => void save('json')} className="font-semibold text-sky-600 disabled:opacity-40">CSL-JSON</button>
    {selected > 0 && selected <= 25 && <button type="button" disabled={busy} onClick={() => void save('bundle')}
      className="font-semibold text-sky-600 disabled:opacity-40">공유 발췌 파일</button>}
    {missingCount > 0 && <p role="status" className="basis-full text-amber-700 dark:text-amber-300">
      최근 내보내기에서 현재 찾을 수 없는 발췌 {missingCount}개를 제외했습니다. 바구니에서 기록을 확인해 주세요.
    </p>}
    <p role="status" className="sr-only">{exportStatus}</p>
  </div>
}
