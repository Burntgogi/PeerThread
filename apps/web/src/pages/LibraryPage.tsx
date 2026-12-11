import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Collection, Paper } from '@xpaper/shared'
import {
  BookOpen,
  FileX2,
  Folder,
  FolderPlus,
  Briefcase,
  ListChecks,
  Loader2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { collectionKindLabel, formatBytes, formatRelativeTime } from '../lib/format'
import { useUiStore } from '../lib/uiStore'
import { ProgressRing } from '../components/common/ProgressRing'
import { EmptyState } from '../components/common/EmptyState'
import { Modal } from '../components/common/Modal'
import { CollectionPicker } from '../components/common/CollectionPicker'
import { PostCard } from '../components/post/PostCard'
import { UploadDropzone } from '../components/library/UploadDropzone'
import { DetachedRecords } from '../components/library/DetachedRecords'
import { CslImport } from '../components/library/CslImport'
import { NoteBundleImport } from '../components/library/NoteBundleImport'
import { PageRangeEditor } from '../components/library/PageRangeEditor'
import { BibliographyLookup } from '../components/library/BibliographyLookup'

interface CollectionNode {
  collection: Collection
  children: CollectionNode[]
}

function buildCollectionTree(items: Collection[]): CollectionNode[] {
  const byParent = new Map<number | null, Collection[]>()
  for (const item of items) {
    const key = item.parent_id ?? null
    const list = byParent.get(key) ?? []
    list.push(item)
    byParent.set(key, list)
  }
  const build = (parentId: number | null): CollectionNode[] =>
    (byParent.get(parentId) ?? []).map(col => ({
      collection: col,
      children: build(col.id),
    }))
  return build(null)
}

function KindIcon({ kind, className = 'h-4 w-4' }: { kind: Collection['kind']; className?: string }) {
  if (kind === 'project') return <Briefcase className={className} />
  if (kind === 'list') return <ListChecks className={className} />
  return <Folder className={className} />
}

export function LibraryPage() {
  const { collectionId: colParam } = useParams<{ collectionId?: string }>()
  const activeCollectionId = colParam ? Number(colParam) : null
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)

  const [recursive, setRecursive] = useState(true)
  const [stateFilter, setStateFilter] = useState<'all' | 'unread' | 'reading' | 'finished'>('all')
  const [sort, setSort] = useState<'recent' | 'created' | 'title' | 'progress'>('recent')
  const [searchQ, setSearchQ] = useState('')
  const [viewTab, setViewTab] = useState<'papers' | 'posts'>('papers')

  // Modals / Popovers
  const [colModal, setColModal] = useState<
    | { mode: 'create'; parentId: number | null }
    | { mode: 'edit'; collection: Collection }
    | null
  >(null)
  const [colName, setColName] = useState('')
  const [colKind, setColKind] = useState<Collection['kind']>('folder')
  const [colParentId, setColParentId] = useState<string>('')
  const [colColor, setColColor] = useState('#1d9bf0')

  const [pickerPaper, setPickerPaper] = useState<Paper | null>(null)
  const [menuPaperId, setMenuPaperId] = useState<number | null>(null)
  const [editingPaper, setEditingPaper] = useState<Paper | null>(null)
  const [mappingPaper, setMappingPaper] = useState<Paper | null>(null)
  const [deletingPaper, setDeletingPaper] = useState<Paper | null>(null)
  const [detachedPaper, setDetachedPaper] = useState<Paper | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editAuthors, setEditAuthors] = useState('')
  const [structuredAuthors, setStructuredAuthors] = useState<string[] | null>(null)
  const [editYear, setEditYear] = useState('')

  const { data: collections = [] } = useQuery({
    queryKey: queryKeys.collections(),
    queryFn: async () => (await api.request('collections')).data.items,
  })

  const tree = useMemo(() => buildCollectionTree(collections), [collections])
  const activeCollection = useMemo(
    () => collections.find(c => c.id === activeCollectionId) ?? null,
    [collections, activeCollectionId],
  )

  const trimmedQ = searchQ.trim() || undefined

  const { data: papersData, isLoading: papersLoading } = useQuery({
    queryKey: queryKeys.papers({
      collection_id: activeCollectionId ? String(activeCollectionId) : undefined,
      recursive: String(recursive),
      state: stateFilter === 'all' ? undefined : stateFilter,
      sort,
      q: trimmedQ,
      limit: '100',
    }),
    queryFn: async () =>
      (
        await api.request('listPapers', {
          query: {
            collection_id: activeCollectionId ? String(activeCollectionId) : undefined,
            recursive: recursive ? 'true' : 'false',
            state: stateFilter === 'all' ? undefined : stateFilter,
            sort,
            q: trimmedQ,
            limit: '100',
          },
        })
      ).data,
  })

  const { data: colPostsData, isLoading: colPostsLoading } = useQuery({
    queryKey: queryKeys.collectionPosts(activeCollectionId ?? 0),
    queryFn: async () =>
      (
        await api.request('collectionPosts', {
          params: { id: String(activeCollectionId!) },
          query: { limit: '50' },
        })
      ).data,
    enabled: Boolean(activeCollectionId && viewTab === 'posts'),
  })

  const openCreateCollection = (parentId: number | null = null) => {
    setColModal({ mode: 'create', parentId })
    setColName('')
    setColKind('folder')
    setColParentId(parentId ? String(parentId) : '')
    setColColor('#1d9bf0')
  }

  const openEditCollection = (col: Collection) => {
    setColModal({ mode: 'edit', collection: col })
    setColName(col.name)
    setColKind(col.kind)
    setColParentId(col.parent_id ? String(col.parent_id) : '')
    setColColor(col.color ?? '#1d9bf0')
  }

  const saveCollection = useMutation({
    mutationFn: async () => {
      if (!colModal) return
      const payload = {
        name: colName.trim(),
        kind: colKind,
        parent_id: colParentId ? Number(colParentId) : null,
        color: /^#[0-9a-f]{6}$/i.test(colColor) ? colColor : null,
      }
      if (colModal.mode === 'create') {
        return (await api.request('createCollection', { body: payload })).data
      }
      return (
        await api.request('patchCollection', {
          params: { id: String(colModal.collection.id) },
          body: payload,
        })
      ).data
    },
    onSuccess: () => {
      setColModal(null)
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      pushToast('컬렉션을 저장했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const deleteCollection = useMutation({
    mutationFn: async (id: number) => {
      await api.request('deleteCollection', { params: { id: String(id) } })
      return id
    },
    onSuccess: deletedId => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      if (activeCollectionId === deletedId) navigate('/library')
      pushToast('컬렉션을 삭제했습니다. 담긴 논문은 유지됩니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const patchPaper = useMutation({
    mutationFn: async (vars: { id: number; title: string; authors: string[]; year: number | null
      venue: string | null; doi: string | null; arxiv_id: string | null; citekey: string; ai_policy?: Paper['ai_policy'] }) =>
      (
        await api.request('patchPaper', {
          params: { id: String(vars.id) },
          body: { title: vars.title, authors: vars.authors, year: vars.year, venue: vars.venue, doi: vars.doi, arxiv_id: vars.arxiv_id, citekey: vars.citekey, ai_policy: vars.ai_policy },
        })
      ).data,
    onSuccess: updated => {
      setEditingPaper(null)
      queryClient.setQueryData(queryKeys.paper(updated.id), updated)
      for (const key of ['papers', 'references', 'notes', 'likes']) void queryClient.invalidateQueries({ queryKey: [key] })
      pushToast('논문 정보를 수정했습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const dropPdf = useMutation({
    mutationFn: async (id: number) =>
      (await api.request('dropPdf', { params: { id: String(id) } })).data,
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.paper(updated.id), updated)
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage() })
      pushToast('원본 PDF 파일을 삭제했습니다. 게시물은 유지됩니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const reanalyze = useMutation({
    mutationFn: async (paper: Paper) => (await api.request('reanalyzePaper', {
      params: { id: String(paper.id) }, body: { revision: paper.revision },
    })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      pushToast('PDF를 다시 분석합니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const deletePaper = useMutation({
    mutationFn: async (id: number) => {
      await api.request('deletePaper', { params: { id: String(id) } })
    },
    onSuccess: () => {
      setDeletingPaper(null)
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: ['notes'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.storage() })
      pushToast('논문을 삭제했습니다.', 'info')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const renderTreeNodes = (nodes: CollectionNode[], depth = 0) =>
    nodes.map(({ collection: col, children }) => {
      const selected = activeCollectionId === col.id
      return (
        <div key={col.id}>
          <div
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`group flex items-center justify-between gap-1 rounded-xl py-1.5 pr-2 text-sm transition-colors ${
              selected
                ? 'bg-sky-500/10 font-bold text-sky-700 dark:text-sky-300'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'
            }`}
          >
            <Link
              to={`/c/${col.id}`}
              onClick={() => setViewTab('papers')}
              className="flex min-w-0 flex-1 items-center gap-2"
            >
              <span style={{ color: col.color ?? '#1d9bf0' }}>
                <KindIcon kind={col.kind} className="h-4 w-4 shrink-0" />
              </span>
              <span className="truncate">{col.name}</span>
              <span className="shrink-0 rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                {collectionKindLabel(col.kind)}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                {col.paper_count}
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                title="수정"
                onClick={() => openEditCollection(col)}
                className="rounded p-1 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="삭제"
                onClick={() => {
                  if (window.confirm(`"${col.name}" 컬렉션과 하위 컬렉션을 삭제할까요? (논문은 삭제되지 않습니다)`)) {
                    deleteCollection.mutate(col.id)
                  }
                }}
                className="rounded p-1 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {children.length > 0 && renderTreeNodes(children, depth + 1)}
        </div>
      )
    })

  const papers = papersData?.items ?? []

  return (
    <div>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight">
            {activeCollection ? activeCollection.name : '서재'}
          </h1>
          <p className="text-xs text-zinc-500">
            {activeCollection
              ? `${collectionKindLabel(activeCollection.kind)} · 논문 ${activeCollection.paper_count}편 · 게시물 ${activeCollection.post_count}개`
              : `전체 논문 ${papers.length}편`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openCreateCollection(activeCollectionId)}
          className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          새 컬렉션
        </button>
      </header>
      <NoteBundleImport />

      {/* Collection Tree */}
      <section className="border-b border-zinc-200/80 p-3 dark:border-zinc-800/80">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            컬렉션 트리
          </span>
          {activeCollectionId !== null && (
            <Link to="/library" className="text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400">
              전체 서재 보기
            </Link>
          )}
        </div>
        <div className="space-y-0.5">
          <Link
            to="/library"
            onClick={() => setViewTab('papers')}
            className={`flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm ${
              activeCollectionId === null
                ? 'bg-sky-500/10 font-bold text-sky-700 dark:text-sky-300'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'
            }`}
          >
            <BookOpen className="h-4 w-4 text-zinc-500" />
            <span>전체 논문</span>
          </Link>
          {renderTreeNodes(tree)}
        </div>
      </section>

      <section className="border-b border-zinc-200/80 p-3 dark:border-zinc-800/80">
        <UploadDropzone key={activeCollection?.id ?? 'library'} defaultCollectionId={activeCollection?.id} />
      </section>

      {/* Tabs when inside a collection (Papers vs Saved Posts) */}
      {activeCollection && (
        <div className="flex border-b border-zinc-200/80 dark:border-zinc-800/80">
          <button
            type="button"
            onClick={() => setViewTab('papers')}
            className={`flex-1 py-2.5 text-xs font-bold transition-colors ${
              viewTab === 'papers'
                ? 'border-b-2 border-sky-500 text-sky-600 dark:text-sky-400'
                : 'text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-950'
            }`}
          >
            논문 ({activeCollection.paper_count})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('posts')}
            className={`flex-1 py-2.5 text-xs font-bold transition-colors ${
              viewTab === 'posts'
                ? 'border-b-2 border-sky-500 text-sky-600 dark:text-sky-400'
                : 'text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-950'
            }`}
          >
            담긴 게시물 ({activeCollection.post_count})
          </button>
        </div>
      )}

      {viewTab === 'posts' && activeCollection ? (
        <div>
          {colPostsLoading ? (
            <div className="flex justify-center py-12 text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : !colPostsData?.items.length ? (
            <EmptyState
              title="담긴 게시물이 없어요"
              description="타임라인이나 스레드에서 게시물의 북마크 버튼으로 이 컬렉션에 담을 수 있습니다."
            />
          ) : (
            colPostsData.items.map(item => (
              <PostCard
                key={item.post.id}
                post={item.post}
                paper={item.paper}
                onOpenThread={() =>
                  item.post.author_type === 'paper'
                    ? navigate(`/papers/${item.paper.id}?seq=${item.post.seq}`)
                    : navigate(`/posts/${item.post.root_id}`)
                }
              />
            ))
          )}
        </div>
      ) : (
        <>
          {/* Filter controls */}
          <section className="space-y-2 border-b border-zinc-200/80 bg-zinc-50/50 p-3 dark:border-zinc-800/80 dark:bg-zinc-950/40">
            <div className="flex flex-wrap items-center gap-2">
              {activeCollectionId !== null && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <input
                    type="checkbox"
                    checked={recursive}
                    onChange={e => setRecursive(e.target.checked)}
                    className="accent-sky-500"
                  />
                  하위 컬렉션 포함
                </label>
              )}

              <select
                value={stateFilter}
                onChange={e => setStateFilter(e.target.value as typeof stateFilter)}
                aria-label="읽기 상태"
                className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
              >
                <option value="all">전체 상태</option>
                <option value="unread">안 읽음</option>
                <option value="reading">읽는 중</option>
                <option value="finished">완료</option>
              </select>

              <select
                value={sort}
                onChange={e => setSort(e.target.value as typeof sort)}
                aria-label="정렬"
                className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs outline-none dark:border-zinc-800 dark:bg-zinc-900"
              >
                <option value="recent">최근 열람순</option>
                <option value="created">추가순</option>
                <option value="title">제목순</option>
                <option value="progress">진행률순</option>
              </select>
            </div>

            <input
              type="search"
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="제목 또는 저자 필터…"
              className="w-full rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-xs outline-none focus:border-sky-500 dark:border-zinc-800 dark:bg-black"
            />
          </section>

          {/* Paper List */}
          {papersLoading ? (
            <div className="flex justify-center py-12 text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : papers.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-6 w-6" />}
              title="표시할 논문이 없어요"
              description="필터를 변경하거나 새 PDF를 업로드해 보세요."
            />
          ) : (
            <div>
              {papers.map(paper => {
                const progress = paper.post_count > 0 ? paper.read_seq / paper.post_count : 0
                const menuOpen = menuPaperId === paper.id
                return (
                  <div
                    key={paper.id}
                    className="relative flex items-start gap-3 border-b border-zinc-200/80 px-4 py-3.5 transition-colors hover:bg-zinc-50/70 dark:border-zinc-800/80 dark:hover:bg-zinc-950/70"
                  >
                    <Link to={`/papers/${paper.id}`} className="shrink-0">
                      <ProgressRing value={progress} size={42} />
                    </Link>

                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/papers/${paper.id}`}
                        className="line-clamp-2 text-[15px] font-bold leading-snug hover:underline"
                      >
                        {paper.title}
                      </Link>
                      {paper.authors.length > 0 && (
                        <p className="mt-0.5 truncate text-xs text-zinc-500">
                          {paper.authors.slice(0, 3).join(', ')}
                          {paper.year ? ` · ${paper.year}` : ''}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                        <span className="font-mono">
                          {paper.read_seq}/{paper.post_count}
                        </span>
                        <span>· {paper.pdf_state === 'kept' ? `PDF ${formatBytes(paper.pdf_bytes)}` : 'PDF 원본 삭제됨'}</span>
                        <span>· {formatRelativeTime(paper.created_at)}</span>
                        {paper.status === 'ingesting' && <span role="status">· 분석 중…</span>}
                        {Boolean(paper.detached_count) && (
                          <button type="button" onClick={() => setDetachedPaper(paper)} className="text-sky-600 hover:underline">
                            위치를 잃은 기록 {paper.detached_count}개
                          </button>
                        )}
                      </div>
                      {paper.status === 'ready' && paper.error && (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">재분석 실패 · {paper.error} 이전 판을 읽을 수 있습니다.</p>
                      )}
                    </div>

                    <div className="relative">
                      <button
                        type="button"
                        id={'paper-menu-' + paper.id}
                        aria-label="논문 메뉴"
                        aria-expanded={menuOpen}
                        onClick={() => setMenuPaperId(menuOpen ? null : paper.id)}
                        className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>

                      {menuOpen && (
                        <div className="absolute right-0 z-30 mt-1 w-48 rounded-2xl border border-zinc-200 bg-white p-1.5 text-xs shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
                          <button
                            type="button"
                            onClick={() => {
                              setMenuPaperId(null)
                              setPickerPaper(paper)
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                            컬렉션에 담기 / 빼기
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              document.getElementById('paper-menu-' + paper.id)?.focus()
                              setMenuPaperId(null)
                              setEditingPaper(paper)
                              setEditTitle(paper.title)
                              setEditAuthors(paper.authors.join(', '))
                              setStructuredAuthors(paper.authors)
                              setEditYear(paper.year ? String(paper.year) : '')
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            서지 정보 수정
                          </button>
                          {paper.status === 'ready' && <Link to={`/papers/${paper.id}/brief`}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-900">
                            <BookOpen className="h-3.5 w-3.5" /> 논문 둘러보기
                          </Link>}
                          {paper.status === 'ready' && paper.page_count > 0 && <button type="button"
                            onClick={() => {
                              document.getElementById('paper-menu-' + paper.id)?.focus()
                              setMappingPaper(paper)
                              setMenuPaperId(null)
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900">
                            <BookOpen className="h-3.5 w-3.5" /> 인쇄 쪽 보정
                          </button>}
                          {paper.status === 'ready' && (
                            <button type="button" disabled={reanalyze.isPending || paper.pdf_state === 'dropped'}
                              onClick={() => { setMenuPaperId(null); reanalyze.mutate(paper) }}
                              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-zinc-100 disabled:text-zinc-400 dark:hover:bg-zinc-900">
                              <RotateCcw className="h-3.5 w-3.5" />
                              {paper.pdf_state === 'dropped' ? '재분석하려면 같은 PDF 첨부' : '다시 분석하기'}
                            </button>
                          )}
                          {paper.pdf_state === 'kept' && paper.status !== 'ingesting' && (
                            <button
                              type="button"
                              onClick={() => {
                                setMenuPaperId(null)
                                if (window.confirm(`"${paper.title}"의 원본 PDF(${formatBytes(paper.pdf_bytes)})를 삭제할까요? 게시물과 좋아요는 유지됩니다.`)) {
                                  dropPdf.mutate(paper.id)
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                            >
                              <FileX2 className="h-3.5 w-3.5" />
                              원본 PDF 삭제 (용량 확보)
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setMenuPaperId(null)
                              setDeletingPaper(paper)
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            논문 삭제
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Collection Picker Modal */}
      {detachedPaper && <DetachedRecords paper={papers.find(p => p.id === detachedPaper.id) ?? detachedPaper} onClose={() => setDetachedPaper(null)} />}
      {pickerPaper && (
        <CollectionPicker
          itemType="paper"
          itemId={pickerPaper.id}
          selectedIds={pickerPaper.collection_ids}
          onClose={() => setPickerPaper(null)}
        />
      )}

      {/* Create / Edit Collection Modal */}
      {colModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setColModal(null)}
        >
          <form
            className="w-full max-w-sm space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
            onClick={e => e.stopPropagation()}
            onSubmit={e => {
              e.preventDefault()
              if (colName.trim()) saveCollection.mutate()
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {colModal.mode === 'create' ? '새 컬렉션 만들기' : '컬렉션 수정'}
              </h3>
              <button
                type="button"
                onClick={() => setColModal(null)}
                className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-500">이름</label>
              <input
                type="text"
                required
                value={colName}
                onChange={e => setColName(e.target.value)}
                placeholder="예: 석사 논문, Transformer"
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">종류</label>
                <select
                  value={colKind}
                  onChange={e => setColKind(e.target.value as Collection['kind'])}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-sm outline-none dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <option value="project">프로젝트 (project)</option>
                  <option value="folder">폴더 (folder)</option>
                  <option value="list">리스트 (list)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">색상</label>
                <input
                  type="color"
                  value={colColor}
                  onChange={e => setColColor(e.target.value)}
                  className="h-[38px] w-full cursor-pointer rounded-xl border border-zinc-200 bg-transparent p-1 dark:border-zinc-800"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-500">상위 컬렉션</label>
              <select
                value={colParentId}
                onChange={e => setColParentId(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-sm outline-none dark:border-zinc-800 dark:bg-zinc-900"
              >
                <option value="">최상위 (없음)</option>
                {collections
                  .filter(c => colModal.mode === 'create' || c.id !== colModal.collection.id)
                  .map(c => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({collectionKindLabel(c.kind)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setColModal(null)}
                className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={!colName.trim() || saveCollection.isPending}
                className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
              >
                저장
              </button>
            </div>
          </form>
        </div>
      )}

      {deletingPaper && (
        <Modal label="논문 삭제 확인" className="bg-black/50 p-4" onClose={() => {
          if (!deletePaper.isPending) setDeletingPaper(null)
        }}>
          <div className="mx-auto mt-[15vh] max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl dark:bg-zinc-950">
            <h3 className="font-bold">논문 삭제</h3>
            <p className="break-words text-sm">{deletingPaper.title}</p>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              논문과 함께 좋아요 {deletingPaper.like_count}개, 답글 {deletingPaper.reply_count}개,
              재분석 보관 기록 {deletingPaper.detached_count ?? 0}개가 삭제됩니다.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <Link to={`/notes?paper_id=${deletingPaper.id}&include_likes=true`} className="mr-auto text-sm font-semibold text-sky-600"
                onClick={() => setDeletingPaper(null)}>삭제 전에 발췌 내보내기</Link>
              <button type="button" disabled={deletePaper.isPending} onClick={() => setDeletingPaper(null)}
                className="rounded-full border px-4 py-1.5 text-sm">취소</button>
              <button type="button" disabled={deletePaper.isPending} onClick={() => deletePaper.mutate(deletingPaper.id)}
                className="rounded-full bg-rose-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40">삭제</button>
            </div>
          </div>
        </Modal>
      )}

      {mappingPaper && <PageRangeEditor paper={mappingPaper} onClose={() => setMappingPaper(null)} />}

      {/* Edit Paper Metadata Modal */}
      {editingPaper && (
        <Modal label="논문 정보 수정" className="bg-black/50 p-4" onClose={() => setEditingPaper(null)}>
          <form
            className="mx-auto mt-[3vh] max-h-[90dvh] w-full max-w-md space-y-3 overflow-auto rounded-2xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
            onClick={e => e.stopPropagation()}
            onSubmit={e => {
              e.preventDefault()
              const authors = structuredAuthors ?? editAuthors
                .split(',')
                .map(s => s.trim())
                .filter(Boolean)
              const yearNum = editYear.trim() ? Number(editYear.trim()) : null
              const fields = new FormData(e.currentTarget)
              const metadata = (key: string) => String(fields.get(key) ?? '').trim() || null
              const policy = fields.get('ai_policy') === 'blocked' ? 'blocked' : 'allow_configured'
              patchPaper.mutate({
                id: editingPaper.id,
                title: editTitle.trim(),
                authors,
                year: yearNum && Number.isInteger(yearNum) ? yearNum : null,
                venue: metadata('venue'),
                doi: metadata('doi'),
                arxiv_id: metadata('arxiv_id'),
                citekey: String(fields.get('citekey') ?? '').trim(),
                ai_policy: policy !== (editingPaper.ai_policy ?? 'allow_configured') ? policy : undefined,
              })
            }}
          >
            <h3 className="text-sm font-bold">논문 정보 수정</h3>
            <div>
              <label htmlFor="paper-edit-title" className="mb-1 block text-xs font-semibold text-zinc-500">제목</label>
              <input
                id="paper-edit-title"
                type="text"
                required
                value={editTitle}
                onChange={e => setEditTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
            </div>
            <div>
              <label htmlFor="paper-edit-authors" className="mb-1 block text-xs font-semibold text-zinc-500">저자 (쉼표 구분)</label>
              <input
                id="paper-edit-authors"
                type="text"
                value={editAuthors}
                onChange={e => { setEditAuthors(e.target.value); setStructuredAuthors(null) }}
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
            </div>
            <div>
              <label htmlFor="paper-edit-year" className="mb-1 block text-xs font-semibold text-zinc-500">출판 연도</label>
              <input
                id="paper-edit-year"
                type="number"
                min={1000}
                max={9999}
                value={editYear}
                onChange={e => setEditYear(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
              />
            </div>
            {([['venue', '학술지·학회'], ['doi', 'DOI'], ['arxiv_id', 'arXiv ID']] as const).map(([key, label]) => (
              <label key={key} className="block text-xs font-semibold text-zinc-500">
                {label}
                <input name={key} type="text" defaultValue={editingPaper[key] ?? ''} maxLength={500}
                  className="mt-1 w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-zinc-800" />
              </label>
            ))}
            <label className="block text-xs font-semibold text-zinc-500">인용 키
              <input name="citekey" type="text" required pattern={String.raw`[A-Za-z0-9][A-Za-z0-9_.:\-]{0,79}`}
                defaultValue={editingPaper.citekey ?? 'xp-' + editingPaper.id}
                className="mt-1 w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-800" />
            </label>
            <CslImport onApply={(entry, form) => {
              if (!editAuthors.trim()) {
                setEditAuthors(entry.authors)
                setStructuredAuthors(null)
              }
              if (!editYear.trim()) setEditYear(entry.year)
              for (const key of ['venue', 'doi'] as const) {
                const input = form?.elements.namedItem(key)
                if (input instanceof HTMLInputElement && !input.value.trim()) input.value = entry[key]
              }
            }} />
            <BibliographyLookup onApply={(entry, form) => {
              if (!editTitle.trim()) setEditTitle(entry.title)
              if (!editAuthors.trim()) {
                setEditAuthors(entry.authors.join(', '))
                setStructuredAuthors(entry.authors)
              }
              if (!editYear.trim() && entry.year) setEditYear(String(entry.year))
              for (const key of ['venue', 'doi', 'arxiv_id'] as const) {
                const input = form?.elements.namedItem(key)
                if (input instanceof HTMLInputElement && !input.value.trim() && entry[key]) input.value = entry[key]
              }
            }} />
            <label className="block text-xs font-semibold">이 논문의 AI 사용
              <select name="ai_policy" defaultValue={editingPaper.ai_policy ?? 'allow_configured'}
                className="mt-1 block w-full rounded-xl border border-zinc-200 bg-transparent px-3 py-2 dark:border-zinc-800">
                <option value="allow_configured">설정된 모델 허용</option>
                <option value="blocked">모든 AI 요청 차단</option>
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPaper(null)}
                className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={!editTitle.trim() || patchPaper.isPending}
                className="rounded-full bg-sky-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
              >
                저장
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
