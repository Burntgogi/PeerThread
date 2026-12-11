import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import { api, formatApiError } from '../lib/api'
import { useSaveReference } from '../lib/useSaveReference'

export function ReferencesPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const [savedOnly, setSavedOnly] = useState(params.has('saved'))
  const refs = useInfiniteQuery({
    queryKey: ['references', id, savedOnly],
    queryFn: async ({ pageParam }) => (await api.request('references', {
      params: { id }, query: { saved: savedOnly ? 'true' : undefined, cursor: pageParam },
    })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next_cursor ?? undefined,
  })
  const save = useSaveReference(id)
  return <section>
    <header className="border-b border-zinc-200 p-4 dark:border-zinc-800">
      <Link to={`/papers/${id}`} className="text-sm text-sky-600">논문으로 돌아가기</Link>
      <Link to="/reading-list" className="ml-4 text-sm text-sky-600">전체 읽을 목록</Link>
      <h1 className="my-2 text-lg font-bold">참고문헌</h1>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={savedOnly} onChange={e => setSavedOnly(e.target.checked)} /> 읽을 목록만
      </label>
    </header>
    {refs.isPending && <p className="p-4" role="status">참고문헌을 불러오는 중…</p>}
    {refs.error && <p className="p-4" role="alert">{formatApiError(refs.error)} <button onClick={() => void refs.refetch()}>다시 시도</button></p>}
    {save.error && <p className="p-4" role="alert">{formatApiError(save.error)}</p>}
    {refs.data?.pages[0]?.items.length === 0 && <p className="p-4 text-zinc-500">{savedOnly ? '읽을 목록이 비어 있습니다.' : '추출된 참고문헌이 없습니다.'}</p>}
    {refs.data?.pages.flatMap(page => page.items).map((item, index) => (
      <article key={item.text + index} className="border-b border-zinc-200 p-4 text-sm dark:border-zinc-800">
        <p className="break-words leading-relaxed">{item.label && <strong>[{item.label}] </strong>}{item.text}</p>
        {!!item.cited_by?.length && <p className="mt-1 flex flex-wrap gap-2 text-xs">
          본문 인용 {item.cited_by.map(seq => <Link key={seq} to={`/papers/${id}?peek=${seq}`} className="font-semibold text-sky-600">#{seq}</Link>)}
        </p>}
        {!!item.library_matches?.length && <ul aria-label="서재의 논문 후보" className="mt-2 space-y-1 text-xs">
          {item.library_matches.map(match => <li key={match.id}>
            <Link to={'/papers/' + match.id} className="break-words font-semibold text-sky-700 underline dark:text-sky-400">
              {match.title}
            </Link>
            {' · '}{match.matched_by === 'doi' ? 'DOI 일치' : match.matched_by === 'arxiv' ? 'arXiv 문헌 일치' : '제목 후보'}
          </li>)}
        </ul>}
        <button type="button" aria-pressed={item.saved} disabled={save.isPending}
          className="mt-2 rounded-full border px-3 py-1 text-xs font-bold" onClick={() => save.mutate({ text: item.text, saved: !item.saved })}>
          {item.saved ? '읽을 목록에서 빼기' : '읽을 목록에 추가'}
        </button>
      </article>
    ))}
    {refs.hasNextPage && <button disabled={refs.isFetchingNextPage} onClick={() => void refs.fetchNextPage()} className="w-full py-3 text-sm">더 보기</button>}
  </section>
}
