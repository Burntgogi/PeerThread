import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Heart,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { formatRelativeTime, shortTitle } from '../lib/format'
import { PostCard } from '../components/post/PostCard'
import { ExcerptParagraph } from '../components/common/ExcerptParagraph'
import { ExcerptBasket } from '../components/common/ExcerptBasket'
import { excerptLabel, useExcerptBasket } from '../lib/excerptBasket'
import { EmptyState } from '../components/common/EmptyState'

export function LikesPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const paperIdFilter = searchParams.get('paper_id') ?? ''
  const collectionIdFilter = searchParams.get('collection_id') ?? ''
  const sort = (searchParams.get('sort') as 'recent' | 'paper' | null) ?? 'recent'
  const [queryText, setQueryText] = useState('')
  const selected = useExcerptBasket(state => state.items)
  const select = useExcerptBasket(state => state.select)
  const remove = useExcerptBasket(state => state.remove)
  const [highlightMode, setHighlightMode] = useState(false)
  const [highlightIndex, setHighlightIndex] = useState(0)

  const { data: papersData } = useQuery({
    queryKey: queryKeys.papers({ limit: '100', sort: 'recent' }),
    queryFn: async () => (await api.request('listPapers', { query: { limit: '100', sort: 'recent' } })).data,
  })

  const { data: collections } = useQuery({
    queryKey: queryKeys.collections(),
    queryFn: async () => (await api.request('collections')).data.items,
  })

  const trimmedQ = queryText.trim() || undefined

  const likesQuery = useInfiniteQuery({
    queryKey: queryKeys.likes({
      paper_id: paperIdFilter || undefined,
      collection_id: collectionIdFilter || undefined,
      sort,
      q: trimmedQ,
    }),
    queryFn: async ({ pageParam }) =>
      (
        await api.request('likes', {
          query: {
            paper_id: paperIdFilter || undefined,
            collection_id: collectionIdFilter || undefined,
            sort,
            q: trimmedQ,
            cursor: pageParam,
            limit: '30',
          },
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: lastPage => lastPage.next_cursor ?? undefined,
  })

  const items = likesQuery.data?.pages.flatMap(p => p.items) ?? []

  // Keyboard navigation in highlight mode: ArrowLeft / ArrowRight / Escape
  useEffect(() => {
    if (!highlightMode) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHighlightMode(false)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setHighlightIndex(i => Math.min(Math.max(0, items.length - 1), i + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setHighlightIndex(i => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [highlightMode, items.length])

  useEffect(() => {
    if (highlightIndex >= items.length && items.length > 0) {
      setHighlightIndex(items.length - 1)
    }
  }, [highlightIndex, items.length])

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(key, value)
    else next.delete(key)
    setSearchParams(next)
  }

  const jumpToOriginal = (item: (typeof items)[number]) => {
    if (item.post.author_type === 'paper') {
      navigate(`/papers/${item.paper.id}?seq=${item.post.seq}`)
    } else {
      navigate(`/posts/${item.post.root_id}`)
    }
  }

  const activeHighlight = items[highlightIndex]

  return (
    <div>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight">좋아요</h1>
          <div className="flex items-center gap-3">
            <p className="text-xs text-zinc-500">다시 보고 싶은 핵심 구절 {items.length}개</p>
            <Link to="/notes" className="text-xs font-semibold text-sky-600 hover:underline">내 메모</Link>
          </div>
        </div>

        <button
          type="button"
          disabled={items.length === 0}
          onClick={() => {
            setHighlightIndex(0)
            setHighlightMode(v => !v)
          }}
          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-40 ${
            highlightMode
              ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
              : 'bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {highlightMode ? '목록으로 보기' : '하이라이트로 보기'}
        </button>
      </header>

      {/* Filter chips */}
      <section className="space-y-2.5 border-b border-zinc-200/80 bg-zinc-50/60 p-3 dark:border-zinc-800/80 dark:bg-zinc-950/40">
        <div className="flex flex-wrap gap-2">
          <select
            value={paperIdFilter}
            onChange={e => updateParam('paper_id', e.target.value)}
            aria-label="논문 필터"
            className="max-w-[200px] rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <option value="">모든 논문</option>
            {(papersData?.items ?? []).map(p => (
              <option key={p.id} value={String(p.id)}>
                {shortTitle(p.title, 32)}
              </option>
            ))}
          </select>

          <select
            value={collectionIdFilter}
            onChange={e => updateParam('collection_id', e.target.value)}
            aria-label="컬렉션 필터"
            className="max-w-[160px] rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <option value="">모든 컬렉션</option>
            {(collections ?? []).map(c => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-full border border-zinc-200 bg-white p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => updateParam('sort', 'recent')}
              className={`rounded-full px-2.5 py-1 font-medium ${
                sort === 'recent' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-500'
              }`}
            >
              최신순
            </button>
            <button
              type="button"
              onClick={() => updateParam('sort', 'paper')}
              className={`rounded-full px-2.5 py-1 font-medium ${
                sort === 'paper' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-500'
              }`}
            >
              논문순
            </button>
          </div>
        </div>

        <input
          type="search"
          value={queryText}
          onChange={e => setQueryText(e.target.value)}
          placeholder="좋아요한 내용에서 필터링…"
          className="w-full rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-xs outline-none focus:border-sky-500 dark:border-zinc-800 dark:bg-black"
        />
      </section>

      {!highlightMode && <ExcerptBasket />}

      {likesQuery.isLoading ? (
        <div className="flex justify-center py-14 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Heart className="h-6 w-6 text-rose-500" />}
          title="좋아요한 게시물이 없어요"
          description="논문 타임라인을 읽다가 기억하고 싶은 구절에 하트를 눌러보세요."
          action={
            <Link
              to="/"
              className="rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white hover:bg-sky-600"
            >
              홈으로 가기
            </Link>
          }
        />
      ) : highlightMode && activeHighlight ? (
        /* Highlight Reel Mode */
        <section className="p-4">
          <div className="rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-200/80 px-4 py-3 dark:border-zinc-800/80">
              <span className="font-mono text-xs font-bold text-zinc-500">
                하이라이트 {highlightIndex + 1} / {items.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => jumpToOriginal(activeHighlight)}
                  className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-600 hover:bg-sky-500/20 dark:text-sky-400"
                >
                  원위치로 이동
                  <ArrowRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setHighlightMode(false)}
                  aria-label="하이라이트 종료"
                  className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Progress dots */}
            <div className="flex gap-1 px-4 pt-3">
              {items.slice(0, 20).map((it, idx) => (
                <button
                  key={it.post.id}
                  type="button"
                  onClick={() => setHighlightIndex(idx)}
                  aria-label={`${idx + 1}번 하이라이트`}
                  className={`h-1 flex-1 rounded-full transition-colors ${
                    idx === highlightIndex
                      ? 'bg-rose-500'
                      : idx < highlightIndex
                        ? 'bg-rose-300 dark:bg-rose-800'
                        : 'bg-zinc-200 dark:bg-zinc-800'
                  }`}
                />
              ))}
            </div>

            <div className="py-2">
              <PostCard
                post={activeHighlight.post}
                paper={activeHighlight.paper}
                focal
                onOpenThread={p => navigate(`/posts/${p.root_id ?? p.id}`)}
              />
            </div>

            <div className="flex items-center justify-between border-t border-zinc-200/80 px-4 py-3 dark:border-zinc-800/80">
              <button
                type="button"
                disabled={highlightIndex === 0}
                onClick={() => setHighlightIndex(i => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900"
              >
                <ChevronLeft className="h-4 w-4" />
                이전 (←)
              </button>
              <span className="text-[11px] text-zinc-400">키보드 ← / → · Esc 닫기</span>
              <button
                type="button"
                disabled={highlightIndex >= items.length - 1}
                onClick={() => setHighlightIndex(i => Math.min(items.length - 1, i + 1))}
                className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40 dark:bg-white dark:text-zinc-950"
              >
                다음 (→)
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      ) : (
        /* Standard Likes List */
        <div>
          {items.map(item => (
            <div key={item.post.id}>
              <div className="flex items-center gap-3 px-4 pt-2 text-xs">
                {item.excerpt && <label className="inline-flex items-center gap-1"><input type="checkbox"
                  aria-label={excerptLabel(item.excerpt) + ' 선택'} checked={selected.some(entry => entry.key === item.excerpt?.key)}
                  onChange={e => {
                    if (item.excerpt) e.target.checked ? select(item.excerpt) : remove(item.excerpt.key)
                  }} /> 발췌 선택</label>}
                {item.excerpt && (item.excerpt.cut_before || item.excerpt.cut_after || (item.post.thread?.len ?? 0) > 1) &&
                  <ExcerptParagraph entryKey={item.excerpt.key} />}
              </div>
              <PostCard
                post={item.post}
                paper={item.paper}
                onOpenThread={() => jumpToOriginal(item)}
                extraFooter={
                  <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
                    <span>좋아요 {formatRelativeTime(item.liked_at)}</span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation()
                        jumpToOriginal(item)
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-sky-600 hover:underline dark:text-sky-400"
                    >
                      원위치로 이동
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                }
              />
            </div>
          ))}

          {likesQuery.hasNextPage && (
            <div className="p-4 text-center">
              <button
                type="button"
                disabled={likesQuery.isFetchingNextPage}
                onClick={() => void likesQuery.fetchNextPage()}
                className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                더 불러오기
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
