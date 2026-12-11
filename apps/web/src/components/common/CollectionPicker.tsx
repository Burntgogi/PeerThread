import { Modal } from './Modal'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, FolderPlus, X } from 'lucide-react'
import { api, formatApiError } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { collectionKindLabel } from '../../lib/format'
import { useUiStore } from '../../lib/uiStore'

interface CollectionPickerProps {
  itemType: 'paper' | 'post'
  itemId: number
  selectedIds?: number[]
  onClose: () => void
}

export function CollectionPicker({
  itemType,
  itemId,
  selectedIds = [],
  onClose,
}: CollectionPickerProps) {
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const [localAdded, setLocalAdded] = useState<Set<number>>(() => new Set(selectedIds))
  const [newName, setNewName] = useState('')
  const [path, setPath] = useState<{ id: number; name: string }[]>([])
  const parentId = path.at(-1)?.id ?? null

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.collections(),
    queryFn: async () => (await api.request('collections')).data.items,
  })

  const toggleMutation = useMutation({
    mutationFn: async ({ collectionId, present }: { collectionId: number; present: boolean }) => {
      if (present) {
        await api.request('removeMember', {
          params: { id: String(collectionId), item_type: itemType, item_id: String(itemId) },
        })
      } else {
        await api.request('addMember', {
          params: { id: String(collectionId) },
          body: { item_type: itemType, item_id: itemId },
        })
      }
      return { collectionId, present }
    },
    onSuccess: ({ collectionId, present }) => {
      setLocalAdded(prev => {
        const next = new Set(prev)
        if (present) next.delete(collectionId)
        else next.add(collectionId)
        return next
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      if (itemType === 'paper') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.paper(itemId) })
      } else {
        void queryClient.invalidateQueries({ queryKey: queryKeys.collectionPosts(collectionId) })
      }
      pushToast(present ? '컬렉션에서 뺐습니다.' : '컬렉션에 담았습니다.', 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const { data: col } = await api.request('createCollection', {
        body: { name, kind: itemType === 'post' ? 'list' : 'folder', parent_id: parentId },
      })
      await api.request('addMember', {
        params: { id: String(col.id) },
        body: { item_type: itemType, item_id: itemId },
      })
      return col
    },
    onSuccess: col => {
      setNewName('')
      setLocalAdded(prev => new Set(prev).add(col.id))
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections() })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      pushToast(`"${col.name}"에 담았습니다.`, 'success')
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  return (
    <Modal label="컬렉션에 담기" className="flex items-center justify-center bg-black/50 p-4 text-inherit" onClose={onClose}>
      <div
        className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
        onClick={e => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderPlus className="h-4 w-4 text-sky-500" />
            <h3 className="text-sm font-semibold">컬렉션에 담기</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="컬렉션 선택 닫기"
            className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="컬렉션 경로" className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => setPath([])} aria-current={path.length === 0 ? 'location' : undefined}>전체 폴더</button>
          {path.map((entry, index) => <button key={entry.id} type="button" onClick={() => setPath(path.slice(0, index + 1))}
            aria-current={index === path.length - 1 ? 'location' : undefined}>/ {entry.name}</button>)}
        </nav>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {isLoading ? (
            <p className="py-4 text-center text-xs text-zinc-500">불러오는 중…</p>
          ) : !data?.some(col => col.parent_id === parentId) ? (
            <p className="py-4 text-center text-xs text-zinc-500">하위 컬렉션이 없습니다.</p>
          ) : (
            data.filter(col => col.parent_id === parentId).map(col => {
              const checked = localAdded.has(col.id)
              const open = <button type="button" aria-label={`${col.name} 하위 폴더 열기`} onClick={() => setPath([...path, col])}
                className="shrink-0 rounded p-1"><ChevronRight className="size-4" /></button>
              // Posts do not include collection IDs. Both API operations are idempotent.
              if (itemType === 'post') {
                return (
                  <div key={col.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{col.name}</span>
                    {open}
                    {[false, true].map(remove => (
                      <button
                        key={String(remove)}
                        type="button"
                        disabled={toggleMutation.isPending}
                        aria-label={col.name + (remove ? '에서 빼기' : '에 담기')}
                        className="rounded-full border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700"
                        onClick={() => toggleMutation.mutate({ collectionId: col.id, present: remove })}
                      >
                        {remove ? '빼기' : '담기'}
                      </button>
                    ))}
                  </div>
                )
              }
              return (
                <div key={col.id} className="flex items-center">
                {open}
                <button
                  type="button"
                  disabled={toggleMutation.isPending}
                  aria-pressed={checked}
                  onClick={() => toggleMutation.mutate({ collectionId: col.id, present: checked })}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: col.color ?? '#1d9bf0' }}
                    />
                    <span className="truncate font-medium">{col.name}</span>
                    <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                      {collectionKindLabel(col.kind)}
                    </span>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                      checked
                        ? 'border-sky-500 bg-sky-500 text-white'
                        : 'border-zinc-300 dark:border-zinc-700'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
                </div>
              )
            })
          )}
        </div>

        <form
          className="mt-3 flex gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800"
          onSubmit={e => {
            e.preventDefault()
            const trimmed = newName.trim()
            if (trimmed) createMutation.mutate(trimmed)
          }}
        >
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder="새 컬렉션 이름"
            className="flex-1 rounded-xl border border-zinc-200 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-sky-500 dark:border-zinc-800"
          />
          <button
            type="submit"
            disabled={!newName.trim() || createMutation.isPending}
            className="rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-600 disabled:opacity-40"
          >
            만들기
          </button>
        </form>
      </div>
    </Modal>
  )
}
