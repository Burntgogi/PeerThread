import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { routes, type RouteResponse } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'

async function checkArchive(file: File, restore: boolean): Promise<RouteResponse<'inspectBackup', 200>> {
  const response = await fetch(routes.inspectBackup.path + (restore ? '?restore=true' : ''), {
    method: 'POST', headers: { 'Content-Type': 'application/x-tar', 'X-XPaper-CSRF': '1' }, body: file,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error?.message ?? '백업 파일을 확인할 수 없습니다.')
  return result
}

const action = 'rounded-full border border-zinc-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50 dark:border-zinc-700'

export function LibraryBackup() {
  const [pdfs, setPdfs] = useState(true)
  const [file, setFile] = useState<File | null>(null)
  const [consumed, setConsumed] = useState(false)
  const createButton = useRef<HTMLButtonElement>(null)
  const prepare = useMutation({
    mutationFn: async () => (await api.request('prepareBackup', { body: { include_pdfs: pdfs } })).data,
    onSuccess: () => setConsumed(false),
  })
  const check = useMutation({ mutationFn: (restore: boolean) => checkArchive(file!, restore) })
  return <section aria-labelledby="backup-title" className="space-y-3 border-t border-zinc-200 p-4 dark:border-zinc-800">
    <h2 id="backup-title" className="text-sm font-bold">서재 백업·복원</h2>
    <p className="text-sm text-zinc-600 dark:text-zinc-300">논문·메모·컬렉션·독서 기록을 한 파일로 보관합니다. 연결 키와 토큰은 저장하지 않습니다.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pdfs} onChange={event => { setPdfs(event.currentTarget.checked); prepare.reset() }}
          disabled={prepare.isPending} /> 원본 PDF 포함
      </label>
      <button ref={createButton} type="button" className={action} disabled={prepare.isPending} onClick={() => prepare.mutate()}>
        {prepare.isPending ? '백업 준비 중…' : '백업 만들기'}
      </button>
      {prepare.data && !consumed && <a className="text-sm font-semibold text-sky-700 underline dark:text-sky-400"
        href={routes.downloadBackup.path.replace(':token', prepare.data.token)} download
        onClick={() => {
          window.setTimeout(() => {
            setConsumed(true)
            createButton.current?.focus()
          }, 0)
        }}>백업 파일 다운로드</a>}
    </div>
    {prepare.error && <p role="alert" className="text-sm text-rose-600">{formatApiError(prepare.error)}</p>}
    {prepare.data && !consumed && <p role="status" className="text-xs">백업 파일을 다운로드할 수 있습니다.</p>}
    <div className="space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <label className="block text-sm font-semibold">백업 파일 선택
        <input type="file" accept=".tar,application/x-tar" disabled={check.isPending}
          className="mt-1 block w-full min-w-0 max-w-full text-xs" onChange={event => {
            setFile(event.currentTarget.files?.[0] ?? null)
            check.reset()
          }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action} disabled={!file || check.isPending} onClick={() => check.mutate(false)}>백업 검증</button>
        {check.data && !check.data.restored_path && <button type="button" className={action} disabled={check.isPending}
          onClick={() => check.mutate(true)}>별도 서재에 복원</button>}
      </div>
      {check.isPending && <p role="status" className="text-sm">{check.variables ? '별도 서재에 복원 중…' : '백업 검증 중…'}</p>}
      {check.error && <p role="alert" className="text-sm text-rose-600">{formatApiError(check.error)}</p>}
      {check.data && <div role="status" className="space-y-1 text-sm">
        <p>무결성 확인 완료 · SQLite v{check.data.database_version} · 원본 PDF {check.data.includes_pdfs ? '포함' : '없음'}</p>
        {check.data.restored_path && <>
          <p>별도 서재에 복원했습니다. 복원본으로 앱을 실행할 때 아래 경로를 <code>XPAPER_DATA_DIR</code>로 지정하세요.</p>
          <code className="block break-all rounded-md bg-zinc-100 p-2 dark:bg-zinc-800">{check.data.restored_path}</code>
        </>}
      </div>}
      <p className="text-xs text-zinc-600 dark:text-zinc-300">복원은 현재 서재와 다른 폴더에 저장됩니다.</p>
    </div>
  </section>
}
