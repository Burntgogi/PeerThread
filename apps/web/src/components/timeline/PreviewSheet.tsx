import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PaperSummary } from '@xpaper/shared'
import { api, formatApiError, isConflictCode } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { Modal } from '../common/Modal'
import { PostCard } from '../post/PostCard'

export function PreviewSheet({ paper, revision, seq, onClose, onJump }: {
  paper: Pick<PaperSummary, 'id' | 'title'> & { pdf_state?: 'kept' | 'dropped'; read_seq: number; revealed_seq: number }
  revision: number
  seq: number
  onClose: () => void
  onJump: (seq: number) => void
}) {
  const navigate = useNavigate()
  const cache = useQueryClient()
  const viewport = useRef<HTMLDivElement>(null)
  const result = useQuery({
    queryKey: [...queryKeys.around(paper.id, seq, revision), 'preview'],
    gcTime: 0,
    queryFn: async ({ signal }) => (await api.request('around', { params: { id: String(paper.id) }, signal,
      query: { revision: String(revision), seq: String(seq), include_unrevealed: 'true' } })).data,
  })
  useEffect(() => {
    if (isConflictCode(result.error, 'stale_revision')) {
      void cache.invalidateQueries({ queryKey: queryKeys.paper(paper.id) })
      void cache.invalidateQueries({ queryKey: ['outline', paper.id] })
    }
  }, [result.error, cache, paper.id])
  const cards = result.data?.preview ?? result.data?.batch
  const targetId = result.data?.target_id
  useEffect(() => {
    const el = viewport.current?.querySelector<HTMLElement>(`[data-post-id="${targetId}"]`)
    if (el && viewport.current) {
      viewport.current.scrollTop += el.getBoundingClientRect().top - viewport.current.getBoundingClientRect().top - 8
    }
  }, [targetId])
  return (
    <Modal label="원문 미리보기" className="bg-black/50 px-2 py-[5vh]" onClose={onClose}>
      <section className="mx-auto flex max-h-[90dvh] max-w-2xl flex-col rounded-2xl bg-white shadow-xl dark:bg-zinc-950">
        <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div><h2 className="font-bold">원문 미리보기 · #{seq}</h2><p className="text-xs text-zinc-500">순차 읽기 위치를 유지합니다 · 읽음 #{paper.read_seq} · 열림 #{paper.revealed_seq}</p></div>
          <button type="button" onClick={onClose} className="shrink-0 rounded-full px-3 py-2 text-sm font-semibold text-sky-600">닫고 돌아가기</button>
        </header>
        <div className="overflow-y-auto overscroll-contain" ref={viewport}>
          {result.isPending && <p className="p-4" role="status">원문을 불러오는 중…</p>}
          {result.isError && <p className="p-4" role="alert">{formatApiError(result.error)}</p>}
          {cards?.posts.map(post => <PostCard key={post.id} post={post} paper={paper} highlighted={post.id === targetId}
            onOpenThread={() => navigate('/posts/' + post.id)} onJumpToSeq={onJump}
            onReplyClick={() => navigate('/posts/' + post.id, { state: { focusComposer: true } })} />)}
        </div>
      </section>
    </Modal>
  )
}
