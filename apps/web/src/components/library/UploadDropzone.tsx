import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { FileUp, Loader2 } from 'lucide-react'
import { api, formatApiError } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { useUiStore } from '../../lib/uiStore'
import { useI18n } from '../../lib/i18n'

interface UploadDropzoneProps {
  defaultCollectionId?: number
  onUploaded?: (paperId: number, duplicate: boolean) => void
}

export function UploadDropzone({ defaultCollectionId, onUploaded }: UploadDropzoneProps) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const busy = useRef(false)
  const [uploading, setUploading] = useState(false)
  const [uploads, setUploads] = useState<{ name: string; status: string; id?: number; retry?: File }[]>([])
  const [collectionId, setCollectionId] = useState<string>(
    defaultCollectionId ? String(defaultCollectionId) : '',
  )
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)

  const { data: collections } = useQuery({
    queryKey: queryKeys.collections(),
    queryFn: async () => (await api.request('collections')).data.items,
  })

  const send = async (files: File[], retryIndex?: number) => {
    if (busy.current || !files.length) return
    busy.current = true
    setUploading(true)
    if (retryIndex === undefined) setUploads(files.map(file => ({ name: file.name, status: '대기' })))
    const update = (index: number, entry: typeof uploads[number]) =>
      setUploads(current => current.map((item, i) => i === index ? entry : item))
    try {
      for (const [i, file] of files.entries()) {
        const index = retryIndex ?? i
        const name = file.name
        update(index, { name, status: '업로드 중' })
        try {
          if (!name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') throw new Error('PDF 파일만 업로드할 수 있습니다.')
          const { data } = await api.request('uploadPaper', { body: { file, collection_id: collectionId || undefined } })
          update(index, { name, id: data.paper.id, status: data.reattached ? '원본 PDF를 다시 첨부했습니다.' :
            data.duplicate ? '이미 서재에 있음' : '분석 요청 완료' })
          if (files.length === 1 && retryIndex === undefined) onUploaded?.(data.paper.id, data.duplicate)
        } catch (error) {
          update(index, { name, status: formatApiError(error, '업로드 실패'), retry: file })
          if (files.length === 1) pushToast(formatApiError(error, 'PDF 업로드에 실패했습니다.'), 'error')
        }
      }
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      setUploading(false)
      busy.current = false
    }
  }

  return (
    <div
      onDragOver={e => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        void send(Array.from(e.dataTransfer.files))
      }}
      className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${
        dragging
          ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
          : 'border-zinc-200 bg-zinc-50/50 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/40 dark:hover:border-zinc-700'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={e => {
          void send(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />

      <div className="flex flex-col items-center text-center">
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-sky-500/10 text-sky-500">
          {uploading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <FileUp className="h-5 w-5" />
          )}
        </div>
        <p className="text-sm font-semibold">
          {uploading
            ? t('upload.uploading', { count: uploads.length || 1 })
            : dragging
              ? t('upload.dragging')
              : t('upload.idle')}
        </p>
        <p className="mt-0.5 text-xs text-zinc-500">
          {t('upload.hint')}
        </p>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            aria-disabled={uploading}
            onClick={() => { if (!busy.current) inputRef.current?.click() }}
            className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 aria-disabled:opacity-50"
          >
            PDF 파일 선택
          </button>

          {collections && collections.length > 0 && !defaultCollectionId && (
            <select
              value={collectionId}
              onChange={e => setCollectionId(e.target.value)}
              aria-label="컬렉션 지정"
              className="rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
            >
              <option value="">컬렉션 미지정</option>
              {collections.map(col => (
                <option key={col.id} value={String(col.id)}>
                  {col.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {uploads.length > 0 && <ul className="mt-3 space-y-1 text-xs" aria-label="PDF별 업로드 결과">
        {uploads.map((item, index) => <li key={index} className="flex flex-wrap items-center gap-2 break-all">
          <span>{item.name}</span>
          <span role="status">{item.status}</span>
          {item.id && <Link className="font-semibold text-sky-600" to={`/papers/${item.id}`}>논문 열기</Link>}
          {item.retry && <button type="button" disabled={uploading} className="font-semibold text-sky-600"
            onClick={() => { if (item.retry) void send([item.retry], index) }}>다시 시도</button>}
        </li>)}
      </ul>}
    </div>
  )
}
