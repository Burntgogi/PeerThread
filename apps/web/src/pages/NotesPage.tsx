import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import type { NoteEntry } from '@xpaper/shared'
import { api, formatApiError, pdfPageUrl } from '../lib/api'
import { ExcerptParagraph } from '../components/common/ExcerptParagraph'
import { ExcerptBasket } from '../components/common/ExcerptBasket'
import { excerptLabel, useExcerptBasket } from '../lib/excerptBasket'
import { formatRelativeTime } from '../lib/format'
import { queryKeys } from '../lib/queryKeys'
import { CitationReview } from '../components/library/CitationReview'
import { CollectionPicker } from '../components/common/CollectionPicker'

const fieldClass = 'min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-black'
const linkClass = 'text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400'

export function NotesPage({ embedded = false, onPreview }: { embedded?: boolean; onPreview?: (paperId: number, seq: number) => void }) {
  const [params, setParams] = useSearchParams()
  const [reviewing, setReviewing] = useState<NoteEntry | null>(null)
  const [folderPost, setFolderPost] = useState<number | null>(null)
  const selected = useExcerptBasket(state => state.items)
  const select = useExcerptBasket(state => state.select)
  const remove = useExcerptBasket(state => state.remove)
  const filters = {
    paper_id: params.get('paper_id') || undefined,
    tag: params.get('tag') || undefined,
    q: params.get('q') || undefined,
    include_likes: embedded || params.get('include_likes') === 'true' ? 'true' as const : 'false' as const,
  }
  const setFilter = (key: keyof typeof filters, value: string) => {
    const next = new URLSearchParams(params)
    if (value.trim()) next.set(key, value.trim())
    else next.delete(key)
    setParams(next)
  }
  const notes = useInfiniteQuery({
    queryKey: ['notes', filters],
    queryFn: async ({ pageParam }) => (await api.request('notes', {
      query: { ...filters, cursor: pageParam },
    })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.next_cursor ?? undefined,
    enabled: !embedded || !!filters.q?.trim(),
  })
  const paperParams = { sort: 'title', limit: '100' } as const
  const papers = useInfiniteQuery({
    queryKey: [...queryKeys.papers(paperParams), 'pages'],
    queryFn: async ({ pageParam }) => (await api.request('listPapers', {
      query: { ...paperParams, cursor: pageParam },
    })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.next_cursor ?? undefined,
    enabled: !embedded,
  })
  const items = notes.data?.pages.flatMap(page => page.items) ?? []
  async function exportNotes(context: boolean) {
    const result: NoteEntry[] = []
    let cursor: string | undefined
    do {
      const { data } = await api.request('notes', { query: { ...filters, cursor, limit: '100', include_context: context ? 'true' : 'false' } })
      result.push(...data.items)
      cursor = data.next_cursor ?? undefined
    } while (cursor)
    return result
  }
  return (
    <div>
      {!embedded && <header className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-lg font-extrabold">내 메모</h1>
        <Link to="/library" className={linkClass}>서재 폴더 보기</Link>
      </header>}
      <ExcerptBasket loadAll={items.length ? exportNotes : undefined} />
      {embedded && filters.tag && <button type="button" className={linkClass + ' m-3'} onClick={() => setFilter('tag', '')}>
        #{filters.tag} 필터 지우기
      </button>}
      {!embedded && <form key={params.toString()} onSubmit={event => {
        event.preventDefault()
        const entries = new FormData(event.currentTarget)
        const next = new URLSearchParams()
        for (const [name, value] of entries) if (String(value).trim()) next.set(name, String(value).trim())
        setParams(next)
      }} className="flex flex-wrap items-center gap-2 border-b border-zinc-200 p-3 dark:border-zinc-800">
        <select name="paper_id" aria-label="논문 필터" defaultValue={filters.paper_id ?? ''} className={fieldClass + ' max-w-full'}>
          <option value="">모든 논문</option>
          {papers.data?.pages.flatMap(page => page.items).map(paper => <option key={paper.id} value={paper.id}>{paper.title}</option>)}
          {filters.paper_id && !papers.data?.pages.some(page => page.items.some(paper => String(paper.id) === filters.paper_id)) && (
            <option value={filters.paper_id}>논문 #{filters.paper_id}</option>
          )}
        </select>
        {papers.hasNextPage && <button type="button" className={linkClass} disabled={papers.isFetchingNextPage}
          onClick={() => papers.fetchNextPage()}>논문 목록 더 보기</button>}
        <input name="tag" defaultValue={filters.tag} maxLength={2000} aria-label="태그" placeholder="#태그" className={fieldClass + ' w-28'} />
        <input name="q" type="search" defaultValue={filters.q} maxLength={300} aria-label="메모 검색" placeholder="메모·인용문·논문 제목"
          className={fieldClass + ' flex-1 basis-36'} />
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="include_likes" value="true"
          defaultChecked={filters.include_likes === 'true'} onChange={e => e.currentTarget.form?.requestSubmit()} /> 하트만 누른 글 포함</label>
        <button className={linkClass}>검색</button>
        {params.size > 0 && <Link to="/notes" className={linkClass}>필터 지우기</Link>}
      </form>}
      {embedded && !filters.q && <p className="p-4 text-sm">발췌에서 찾을 검색어를 입력해 주세요.</p>}
      {notes.isLoading && <p className="p-4 text-sm" role="status">메모를 불러오는 중…</p>}
      {notes.isError && <p className="p-4 text-sm text-rose-600" role="alert">{formatApiError(notes.error)}
        {' '}<button type="button" onClick={() => notes.refetch()} className={linkClass}>다시 시도</button></p>}
      {notes.isSuccess && !items.length && <p className="p-6 text-sm text-zinc-500">
        {embedded ? '저장한 발췌에서 찾지 못했습니다. 원문·답글 보기에서 미열람 원문까지 검색하거나, 논문 범위와 검색어를 바꿔 보세요.'
          : params.size ? '조건에 맞는 메모가 없습니다.' : '게시물에 남긴 답글과 좋아요 메모가 여기에 표시됩니다.'}
      </p>}
      {items.map(note => (
        <article key={note.key} className="border-b border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex items-start justify-between gap-2">
            <button type="button" onClick={() => setFilter('paper_id', String(note.paper.id))}
              className="text-left text-sm font-bold hover:underline">{note.paper.title}</button>
            <label className="inline-flex shrink-0 items-center gap-1 text-xs text-zinc-500">
              <input type="checkbox" aria-label={excerptLabel(note) + ' 선택'} checked={selected.some(item => item.key === note.key)}
                onChange={event => event.target.checked ? select(note) : remove(note.key)} /> 선택
            </label>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {note.kind === 'like' ? '좋아요 메모' : note.kind === 'highlight' ? '좋아요 발췌' : '내 답글'} · {formatRelativeTime(note.created_at)}
            {note.page_label && ' · 인쇄 ' + note.page_label + '쪽'}{note.page_label_manual && ' (수동 보정)'}
            {note.page && ' · PDF p.' + note.page}{!note.seq && ' · 원문 위치 미확인'}
            {note.citation_review && ' · 직접인용 대조 완료'}
          </p>
          <blockquote className="my-2 whitespace-pre-wrap break-words border-l-2 border-zinc-300 pl-3 text-sm text-zinc-600 dark:text-zinc-400">
            {note.citation_review?.quote ?? note.quote}
          </blockquote>
          {note.liked_reply && <p className="mb-1 whitespace-pre-wrap break-words text-sm">{note.liked_reply.author_type === 'agent' ? '에이전트 답글' : '좋아요한 답글'} · {note.liked_reply.text}</p>}
          {note.text && <p className="whitespace-pre-wrap break-words">{note.text}</p>}
          {note.seq && (note.cut_before || note.cut_after) && <ExcerptParagraph entryKey={note.key} />}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {note.tags.map(tag => <button key={tag} type="button" onClick={() => setFilter('tag', tag)} className={linkClass}>#{tag}</button>)}
            {note.seq && (onPreview ? <button type="button" className={linkClass}
              onClick={() => onPreview(note.paper.id, note.seq!)}>연결 카드 #{note.seq} 미리보기</button>
              : <Link to={'/papers/' + note.paper.id + '?seq=' + note.seq} className={linkClass}>원문 #{note.seq}으로 이동</Link>)}
            {note.post_id && <Link to={'/posts/' + note.post_id} className={linkClass}>스레드 열기</Link>}
            {note.post_id && <button type="button" className={linkClass} onClick={() => setFolderPost(note.post_id)}>폴더에 담기</button>}
            {!note.review_token && note.provenance?.pdf_available && note.page && <a href={pdfPageUrl(note.paper.id, note.page)}
              target="_blank" rel="noopener noreferrer" className={linkClass}>PDF p.{note.page} 대조</a>}
            {note.review_token && <button type="button" className={linkClass} onClick={() => setReviewing(note)}>
              {note.citation_review ? '대조 기록 보기' : '발췌와 원문 대조'}
            </button>}
          </div>
        </article>
      ))}
      {notes.hasNextPage && <button className="w-full py-3 text-sm font-semibold" disabled={notes.isFetchingNextPage}
        onClick={() => notes.fetchNextPage()}>메모 더 보기</button>}
      {reviewing && <CitationReview note={reviewing} onClose={() => setReviewing(null)} />}
      {folderPost !== null && <CollectionPicker itemType="post" itemId={folderPost} onClose={() => setFolderPost(null)} />}
    </div>
  )
}
