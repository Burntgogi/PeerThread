import { useQuery } from '@tanstack/react-query'
import type { Paper } from '@xpaper/shared'
import { api, formatApiError } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { MediaPostCard } from '../post/MediaPostCard'

export function PinnedMedia({ paper, postId, onClose }: { paper: Paper; postId: number; onClose: () => void }) {
  const result = useQuery({
    queryKey: queryKeys.post(postId),
    queryFn: async ({ signal }) => (await api.request('getPost', { params: { id: String(postId) }, signal })).data,
  })
  const post = result.data
  return <aside aria-label="고정한 그림·표" className="fixed right-3 bottom-20 z-20 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg md:bottom-4 dark:border-zinc-800 dark:bg-zinc-950">
    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
      <h2 className="font-bold">고정한 그림·표</h2>
      <button type="button" className="font-semibold text-sky-600" onClick={onClose}>고정 해제</button>
    </div>
    <details open className="max-h-[44dvh] overflow-y-auto overscroll-contain">
      <summary className="cursor-pointer px-3 pb-2 text-xs">미디어 영역</summary>
      {result.isPending && <p role="status" className="p-3 text-sm">불러오는 중…</p>}
      {result.error && <p role="alert" className="p-3 text-sm">{formatApiError(result.error)}</p>}
      {post?.author_type === 'paper' && post.paper_id === paper.id && post.media
        ? <MediaPostCard post={{ ...post, media: post.media }} pdfDropped={paper.pdf_state === 'dropped'} />
        : post && <p className="p-3 text-sm">고정한 그림·표를 찾을 수 없습니다.</p>}
    </details>
  </aside>
}
