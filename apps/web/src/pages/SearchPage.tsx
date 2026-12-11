import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowRight, Loader2, Search as SearchIcon } from 'lucide-react'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { shortTitle } from '../lib/format'
import { PreviewSheet } from '../components/timeline/PreviewSheet'
import { SafeMarkSnippet } from '../components/common/SafeMarkSnippet'
import { EmptyState } from '../components/common/EmptyState'
import { NotesPage } from './NotesPage'

export function SearchPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialQ = searchParams.get('q') ?? ''
  const [inputValue, setInputValue] = useState(initialQ)
  const scope = searchParams.get('scope') === 'liked' ? 'liked' : 'all'
  const paperId = searchParams.get('paper_id') ?? ''
  const includeUnrevealed = searchParams.get('include_unrevealed') === 'true'
  const unit = searchParams.get('unit') === 'paragraph' ? 'paragraph' : 'card'
  const savedView = searchParams.get('view') === 'excerpts'
  const setView = (saved: boolean) => setSearchParams(previous => {
    const next = new URLSearchParams(previous)
    if (saved) next.set('view', 'excerpts')
    else next.delete('view')
    next.delete('tag')
    return next
  }, { replace: true })
  const previewPaperId = Number(searchParams.get('preview_paper'))
  const previewSeq = Number(searchParams.get('peek'))
  const setFilter = (key: string, value?: string) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true, state: location.state })
  }
  const previewPaper = useQuery({
    queryKey: queryKeys.paper(previewPaperId),
    queryFn: async () => (await api.request('getPaper', { params: { id: String(previewPaperId) } })).data,
    enabled: previewPaperId > 0 && previewSeq > 0,
  })
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setInputValue(initialQ)
  }, [initialQ])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const { data: papersData } = useQuery({
    queryKey: queryKeys.papers({ limit: '100', sort: 'recent' }),
    queryFn: async () => (await api.request('listPapers', { query: { limit: '100', sort: 'recent' } })).data,
  })

  const activeQ = (searchParams.get('q') ?? '').trim()

  const searchQuery = useInfiniteQuery({
    queryKey: queryKeys.search({
      q: activeQ,
      scope,
      unit,
      paper_id: paperId || undefined,
      include_unrevealed: String(includeUnrevealed),
    }),
    queryFn: async ({ pageParam }) =>
      (
        await api.request('search', {
          query: {
            q: activeQ,
            scope,
            unit,
            paper_id: paperId || undefined,
            include_unrevealed: includeUnrevealed ? 'true' : 'false',
            cursor: pageParam,
            limit: '20',
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: lastPage => lastPage.next_cursor ?? undefined,
    enabled: activeQ.length > 0 && !savedView,
  })

  const items = searchQuery.data?.pages.flatMap(p => p.items) ?? []

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = inputValue.trim()
    setFilter('q', trimmed)
  }
  const openPreview = (id: number, seq: number) => {
    const next = new URLSearchParams(searchParams)
    next.set('preview_paper', String(id))
    next.set('peek', String(seq))
    setSearchParams(next, { state: { searchPreview: true } })
  }

  return (
    <div>
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 p-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <form onSubmit={submitSearch} className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            ref={inputRef}
            type="search"
            aria-label="검색어"
            maxLength={300}
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            placeholder={savedView ? '저장한 인용과 메모 검색…' : '원문과 답글 검색…'}
            className="w-full rounded-full border border-zinc-200 bg-zinc-100 py-2.5 pr-4 pl-10 text-sm outline-none focus:border-sky-500 focus:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:focus:bg-black"
          />
        </form>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="검색 대상" className="flex gap-2 text-xs">
            <button type="button" aria-pressed={!savedView} onClick={() => setView(false)}
              className="rounded-full px-3 py-1 aria-pressed:bg-sky-100 aria-pressed:font-bold dark:aria-pressed:bg-sky-950">원문·답글</button>
            <button type="button" aria-pressed={savedView} onClick={() => setView(true)}
              className="rounded-full px-3 py-1 aria-pressed:bg-sky-100 aria-pressed:font-bold dark:aria-pressed:bg-sky-950">저장한 발췌</button>
          </div>
          {!savedView && <div className="inline-flex rounded-full border border-zinc-200 bg-white p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              aria-pressed={scope === 'all'}
              onClick={() => setFilter('scope')}
              className={`rounded-full px-3 py-1 font-medium ${
                scope === 'all' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-500'
              }`}
            >
              전체
            </button>
            <button
              type="button"
              aria-pressed={scope === 'liked'}
              onClick={() => setFilter('scope', 'liked')}
              className={`rounded-full px-3 py-1 font-medium ${
                scope === 'liked' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-500'
              }`}
            >
              좋아요만
            </button>
          </div>}

          <select
            value={paperId}
            onChange={e => setFilter('paper_id', e.target.value)}
            aria-label="논문 범위"
            className="max-w-[220px] rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <option value="">모든 논문</option>
            {(papersData?.items ?? []).map(p => (
              <option key={p.id} value={String(p.id)}>
                {shortTitle(p.title, 34)}
              </option>
            ))}
          </select>
          {!savedView && <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={includeUnrevealed} onChange={e => setFilter('include_unrevealed', e.target.checked ? 'true' : undefined)} />
            미열람 원문 포함
          </label>}
          {!savedView && <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={unit === 'paragraph'} onChange={e => setFilter('unit', e.target.checked ? 'paragraph' : undefined)} />
            나뉜 문단 검색
          </label>}
        </div>
      </header>

      {savedView ? <NotesPage embedded onPreview={openPreview} /> : !activeQ ? (
        <EmptyState
          icon={<SearchIcon className="h-6 w-6" />}
          title="검색어를 입력해 주세요"
          description="원문이나 답글을 찾고, 저장한 메모와 인용은 ‘저장한 발췌’에서 검색할 수 있습니다."
        />
      ) : searchQuery.isLoading ? (
        <div className="flex justify-center py-14 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : searchQuery.isError ? (
        <p role="alert" className="p-4">{formatApiError(searchQuery.error)} <button type="button" onClick={() => void searchQuery.refetch()}>다시 시도</button></p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<SearchIcon className="h-6 w-6" />}
          title={`"${activeQ}"에 대한 결과가 없어요`}
          description={includeUnrevealed ? '다른 검색어나 논문 범위를 선택해 보세요.' : '미열람 원문 포함을 켜면 아직 열지 않은 부분도 검색합니다.'}
          action={<div className="flex flex-wrap justify-center gap-3 text-sm font-semibold text-sky-600">
            <button type="button" onClick={() => setView(true)}>저장한 발췌에서 찾기</button>
            {!includeUnrevealed && <button type="button" onClick={() => setFilter('include_unrevealed', 'true')}>미열람 원문도 검색</button>}
            {unit === 'card' && <button type="button" onClick={() => setFilter('unit', 'paragraph')}>카드를 넘나드는 문단에서 찾기</button>}
            {paperId && <button type="button" onClick={() => setFilter('paper_id')}>모든 논문에서 찾기</button>}
          </div>}
        />
      ) : (
        <div>
          <div className="border-b border-zinc-200/80 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800/80">
            {unit === 'paragraph' ? '나뉜 문단' : '검색 결과'} {items.length}건
          </div>
          {items.map(item => (
            <button
              key={item.post.id}
              type="button"
              onClick={() => {
                if (item.post.author_type !== 'paper') {
                  navigate(`/posts/${item.post.root_id}`)
                  return
                }
                openPreview(item.paper.id, item.post.seq)
              }}
              className="block w-full border-b border-zinc-200/80 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 dark:border-zinc-800/80 dark:hover:bg-zinc-950"
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-bold text-zinc-900 dark:text-zinc-100">
                  {item.paper.title}
                </span>
                <span className="shrink-0 font-mono text-zinc-500">
                  {item.unrevealed && '미열람 · '}{item.post.author_type === 'paper' ? `#${item.post.seq}` : '답글/메모'}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                <SafeMarkSnippet snippet={item.snippet} />
              </p>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
                <span>
                  {item.post.section ? item.post.section.title : item.post.author_type === 'agent' ? '에이전트 답글' : '내 메모'}
                </span>
                <span className="inline-flex items-center gap-0.5 font-semibold text-sky-600 dark:text-sky-400">
                  {item.post.author_type === 'paper' ? '원문 미리보기' : '답글로 이동'} <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </button>
          ))}

          {searchQuery.hasNextPage && (
            <div className="p-4 text-center">
              <button
                type="button"
                disabled={searchQuery.isFetchingNextPage}
                onClick={() => void searchQuery.fetchNextPage()}
                className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                더 보기
              </button>
            </div>
          )}
        </div>
      )}
      {previewPaper.data && previewSeq > 0 && (
        <PreviewSheet paper={previewPaper.data} revision={previewPaper.data.revision} seq={previewSeq}
          onJump={seq => setFilter('peek', String(seq))}
          onClose={() => {
            if (location.state?.searchPreview) {
              navigate(-1)
              return
            }
            const next = new URLSearchParams(searchParams)
            next.delete('preview_paper')
            next.delete('peek')
            setSearchParams(next, { replace: true })
          }} />
      )}
    </div>
  )
}
