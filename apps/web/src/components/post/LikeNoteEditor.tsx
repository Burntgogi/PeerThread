import { useEffect, useRef, useState } from 'react'

const noteLimit = 2000

export function LikeNoteEditor({ note, liked, pending, onSave, onCancel }: {
  note: string | null
  liked: boolean
  pending: boolean
  onSave: (value: string | null) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(note ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  const value = draft.trim() || null
  const canSave = (liked || value !== null) && draft.length <= noteLimit && !pending
  useEffect(() => {
    if (!pending) input.current?.focus({ preventScroll: true })
  }, [pending])

  return (
    <form className="mt-2 space-y-2 rounded-lg border border-zinc-200 p-2 dark:border-zinc-800"
      onClick={event => event.stopPropagation()}
      onSubmit={event => {
        event.preventDefault()
        if (canSave) onSave(value)
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          if (!pending) onCancel()
        }
      }}
    >
      <textarea ref={input} aria-label="좋아요 메모" placeholder="메모 또는 #태그" rows={2}
        value={draft} maxLength={noteLimit} disabled={pending}
        onChange={event => setDraft(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }}
        className="block w-full resize-y rounded-md bg-zinc-100 px-2 py-1.5 text-sm text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100"
      />
      <div className="flex flex-wrap items-center justify-end gap-3 text-xs">
        <span className="mr-auto tabular-nums text-zinc-500">{draft.length}/{noteLimit}</span>
        <button type="button" onClick={onCancel} disabled={pending}>취소</button>
        <button type="submit" disabled={!canSave} className="font-bold text-sky-600 disabled:opacity-40">
          {liked ? '메모 저장' : '좋아요와 메모 저장'}
        </button>
      </div>
    </form>
  )
}
