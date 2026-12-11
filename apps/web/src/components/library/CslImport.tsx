import { useState } from 'react'
import { readCsl } from '@xpaper/shared'

export function CslImport({ onApply }: { onApply: (entry: ReturnType<typeof readCsl>[number], form: HTMLFormElement | null) => void }) {
  const [entries, setEntries] = useState<ReturnType<typeof readCsl>>([])
  const [selected, setSelected] = useState(0)
  const [error, setError] = useState(false)
  return <div className="space-y-2 rounded-lg border border-zinc-200 p-2 text-xs dark:border-zinc-800">
    <label className="block">Zotero CSL-JSON 가져오기
      <input className="block max-w-full" type="file" accept=".json,application/json" onChange={async event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        setEntries([])
        setError(false)
        try {
          if (file.size > 2 * 1024 * 1024) throw new Error('large file')
          setEntries(readCsl(await file.text()))
          setSelected(0)
        } catch { setError(true) }
      }} />
    </label>
    {error && <p role="alert">2 MiB 이하의 CSL-JSON 배열 파일을 선택해 주세요.</p>}
    {entries[selected] && <>
      <label className="block">반입할 서지 항목
        <select className="block max-w-full" value={selected} onChange={event => setSelected(Number(event.currentTarget.value))}>
          {entries.map((entry, index) => <option key={index} value={index}>{entry.title}</option>)}
        </select>
      </label>
      <p>{[entries[selected].authors, entries[selected].year, entries[selected].venue, entries[selected].doi].filter(Boolean).join(' · ')}</p>
      <button type="button" className="font-bold text-sky-600" onClick={event => onApply(entries[selected], event.currentTarget.form)}>빈 항목 채우기</button>
    </>}
  </div>
}
