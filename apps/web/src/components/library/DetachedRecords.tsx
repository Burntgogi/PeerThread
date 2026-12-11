import { useState } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type { Paper } from '@xpaper/shared'
import { api, formatApiError, isConflictCode } from '../../lib/api'
import { Modal } from '../common/Modal'

export function DetachedRecords({ paper, onClose }: { paper: Paper; onClose: () => void }) {
  const client = useQueryClient()
  const [reviewId, setReviewId] = useState<number | null>(null)
  const records = useInfiniteQuery({
    queryKey: ['detachedRecords', paper.id, paper.revision],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => (await api.request('detachedRecords', {
      params: { id: String(paper.id) }, query: { cursor: pageParam, with_candidates: 'true' },
    })).data,
    getNextPageParam: last => last.next_cursor ?? undefined,
  })
  const relink = useMutation({
    mutationFn: ({ id, target, merge }: { id: number; target: number; merge: boolean }) => api.request('reattach', {
      params: { id: String(paper.id), record_id: String(id) },
      body: { post_id: target, revision: paper.revision, merge_like: merge },
    }),
    onSuccess: async () => {
      setReviewId(null)
      await Promise.all(['detachedRecords', 'papers', 'paper', 'likes', 'notes', 'timeline', 'thread', 'post', 'search', 'around', 'collections', 'collectionPosts']
        .map(key => client.invalidateQueries({ queryKey: [key] })))
    },
    onError: error => {
      if (isConflictCode(error, 'like_exists')) void records.refetch()
    },
  })
  return (
    <Modal label="위치를 잃은 기록" className="bg-black/40 p-4" onClose={onClose}>
      <div className="mx-auto mt-[8vh] max-h-[82vh] max-w-xl overflow-y-auto rounded-2xl bg-white p-5 dark:bg-zinc-950">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-bold">위치를 잃은 기록</h2>
            <p className="mt-1 text-sm text-zinc-500">{paper.title}</p>
          </div>
          <button type="button" className="shrink-0 text-sm text-sky-600" onClick={onClose}>닫기</button>
        </div>
        <p className="my-3 text-sm">재분석 후 연결할 수 없었던 기록입니다. 이전 판의 원문과 함께 보관합니다.</p>
        {records.isPending && <p>불러오는 중…</p>}
        {records.error && <p role="alert">{formatApiError(records.error)}</p>}
        {records.data?.pages.flatMap(page => page.items).map(item => (
          <article key={item.id} className="space-y-2 border-t border-zinc-200 py-3 text-sm dark:border-zinc-800">
            <p className="text-xs text-zinc-500">
              {item.author_type === 'user' ? '내 메모' : item.author_type === 'agent' ? '에이전트 답글' : '원문'}
              {item.liked_at && ' · 좋아요'}{item.page && ` · PDF ${item.page}쪽`}
            </p>
            <blockquote className="border-l-2 border-zinc-300 pl-3 text-zinc-500">{item.exact}</blockquote>
            {item.author_type !== 'paper' && <p className="whitespace-pre-wrap">{item.post_text}</p>}
            {item.like_note && <p className="whitespace-pre-wrap">좋아요 메모 · {item.like_note}</p>}
            {reviewId !== item.id ? (
              <button type="button" className="text-sky-600" onClick={() => { relink.reset(); setReviewId(item.id) }}>원문 후보 비교</button>
            ) : (
              <div className="space-y-2">
                {!item.candidates?.length && <p>같은 쪽과 이웃 쪽에서 비슷한 구절을 찾지 못했습니다.</p>}
                {item.candidates?.map(c => {
                  const merge = item.author_type === 'paper' && Boolean(item.liked_at) && c.liked
                  return <div key={c.post_id} className="space-y-1 rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
                    <p className="text-xs text-zinc-500">#{c.seq} · PDF {c.page}쪽</p>
                    <p>{c.text}</p>
                    <button type="button" disabled={relink.isPending} className="text-sky-600"
                      onClick={() => relink.mutate({ id: item.id, target: c.post_id, merge })}>
                      {merge ? '기존 좋아요를 유지하고 별도 메모로 연결' : '이 위치에 연결'}
                    </button>
                  </div>
                })}
                {relink.error && <p role="alert">{formatApiError(relink.error)}</p>}
                <button type="button" disabled={relink.isPending} className="text-zinc-500" onClick={() => setReviewId(null)}>보관 유지</button>
              </div>
            )}
          </article>
        ))}
        {records.isSuccess && !records.data.pages[0]?.items.length && <p>위치를 잃은 기록이 없습니다.</p>}
        {records.hasNextPage && (
          <button type="button" className="text-sm text-sky-600" disabled={records.isFetchingNextPage}
            onClick={() => void records.fetchNextPage()}>더 보기</button>
        )}
      </div>
    </Modal>
  )
}
