import { Link, useParams } from 'react-router-dom'
import { useRef } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, formatApiError, isConflictCode } from '../lib/api'

export function ReadingListPage() {
  const list = useInfiniteQuery({
    queryKey: ['readingList'],
    queryFn: async ({ pageParam, signal }) => (await api.request('readingList', { query: { cursor: pageParam }, signal })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next_cursor ?? undefined,
  })
  return <section className="space-y-4 p-4">
    <h1 className="text-lg font-bold">전체 읽을 목록</h1>
    {list.isPending && <p role="status">읽을 목록을 불러오는 중…</p>}
    {list.error && <p role="alert">{formatApiError(list.error)}</p>}
    {list.data?.pages[0]?.items.length === 0 && <p>본문 인용이나 참고문헌 화면에서 읽을 목록에 담을 수 있습니다.</p>}
    <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
      {list.data?.pages.flatMap(page => page.items).map(item => <li key={item.id} className="space-y-1 py-3">
        <p className="break-words text-sm">{item.text}</p>
        <Link className="text-xs font-semibold text-sky-600" to={`/papers/${item.paper_id}/references?saved=1`}>{item.title}의 참고문헌</Link>
      </li>)}
    </ul>
    {list.hasNextPage && <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>더 보기</button>}
  </section>
}

export function PaperBriefPage() {
  const { id = '' } = useParams()
  return <PaperBrief key={id} id={id} />
}

const recoveryConflict = (error: unknown) =>
  ['pdf_dropped', 'stale_revision', 'paper_not_ready'].some(code => isConflictCode(error, code))

function PaperBrief({ id }: { id: string }) {
  const client = useQueryClient()
  const abstractHeading = useRef<HTMLHeadingElement>(null)
  const recoverButton = useRef<HTMLButtonElement>(null)
  const queryKey = ['paperBrief', id]
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.request('paperBrief', { params: { id }, signal })).data,
    staleTime: 0,
  })
  const recover = useMutation({
    mutationFn: (revision: number) => api.request('recoverAbstract', { params: { id }, body: { revision } }),
    onSuccess: () => {
      if (document.activeElement === recoverButton.current || document.activeElement === document.body) {
        abstractHeading.current?.focus()
      }
      return client.invalidateQueries({ queryKey })
    },
    onError: error => {
      if (recoveryConflict(error)) return client.invalidateQueries({ queryKey })
    },
  })
  const brief = result.data
  return <article className="space-y-4 p-4">
    <Link to={`/papers/${id}`} className="text-sm font-semibold text-sky-600">타임라인에서 읽기</Link>
    {result.isPending && <p role="status">논문 둘러보기를 불러오는 중…</p>}
    {result.error && <p role="alert">{formatApiError(result.error)}</p>}
    {brief && <>
      <h1 className="text-lg font-bold">{brief.title}</h1>
      <section aria-busy={recover.isPending}>
        <h2 ref={abstractHeading} tabIndex={-1} className="font-bold">{brief.abstract_kind === 'inferred' ? '첫 페이지 요약 발췌' :
          brief.abstract_kind === 'legacy' ? '저장된 초록 발췌' : '초록'}</h2>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{brief.abstract ?? '추출된 초록이 없습니다.'}</p>
        {brief.abstract_recovery === 'available' && <button ref={recoverButton} type="button"
          className="mt-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold aria-disabled:opacity-50 dark:border-zinc-700"
          aria-disabled={recover.isPending} onClick={() => { if (!recover.isPending) recover.mutate(brief.revision) }}>
          PDF에서 초록 다시 가져오기
        </button>}
        {brief.abstract_recovery === 'needs_pdf' && <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          초록을 다시 가져오려면 <Link className="font-semibold underline" to="/library">서재</Link>에 같은 원본 PDF를 첨부해 주세요.
        </p>}
        {recover.error && !recoveryConflict(recover.error) && !result.error &&
          brief.abstract_recovery === 'available' && recover.variables === brief.revision &&
          <p className="mt-2 text-sm" role="alert">{formatApiError(recover.error)}</p>}
      </section>
      <p role="status" className="sr-only">{recover.isPending ? '초록을 가져오는 중입니다.' :
        recover.isSuccess ? recover.data.data.abstract ? '초록을 가져왔습니다.' : 'PDF에서 초록을 찾지 못했습니다.' : ''}</p>
      <section>
        <h2 className="font-bold">결론 발췌</h2>
        <ul className="mt-1 space-y-2 text-sm">
          {brief.conclusion.map(post => <li key={post.seq}>
            <Link to={`/papers/${id}?peek=${post.seq}`} className="block hover:underline">
              <span className="font-semibold text-sky-600">#{post.seq}</span> {post.text}
            </Link>
          </li>)}
        </ul>
        {!brief.conclusion.length && <p className="text-sm">결론 절을 식별하지 못했습니다.</p>}
      </section>
      <section>
        <h2 className="font-bold">그림·표</h2>
        <ul className="mt-1 space-y-2 text-sm">
          {brief.media.map(post => <li key={post.id}>
            <Link to={`/papers/${id}?peek=${post.seq}`} className="block hover:underline">
              <span className="font-semibold text-sky-600">{(post.author_type === 'paper' ? post.media?.label : undefined) ?? post.meta.figure_label ?? '#' + post.seq}</span> {post.text}
            </Link>
            {post.author_type === 'paper' && post.media && <Link className="mt-1 inline-block text-xs font-semibold text-sky-600"
              to={`/papers/${id}?pin=${post.id}`}>옆에 고정하고 읽기</Link>}
          </li>)}
        </ul>
        {!brief.media.length && <p className="text-sm">추출된 그림이나 표가 없습니다.</p>}
      </section>
      {brief.artifacts.length > 0 && <section>
        <h2 className="font-bold">코드·데이터·보충자료 후보</h2>
        <ul className="mt-1 space-y-2 text-sm">
          {brief.artifacts.map(item => <li key={item.url} className="flex flex-wrap items-baseline gap-x-2">
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all hover:underline">{item.url}</a>
            <Link to={'/papers/' + id + '?peek=' + item.seq} className="text-xs font-semibold text-sky-600">원문 #{item.seq}</Link>
          </li>)}
        </ul>
      </section>}
    </>}
  </article>
}
