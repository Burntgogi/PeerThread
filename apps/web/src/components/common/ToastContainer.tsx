import { X } from 'lucide-react'
import { useUiStore } from '../../lib/uiStore'

export function ToastContainer() {
  const toasts = useUiStore(s => s.toasts)
  const dismissToast = useUiStore(s => s.dismissToast)

  if (toasts.length === 0) return null

  return (
    <div className="pointer-events-none fixed right-4 bottom-20 z-50 flex flex-col gap-2 min-[700px]:bottom-6">
      {toasts.map(toast => {
        const toneClass =
          toast.tone === 'error'
            ? 'border-rose-500/40 bg-rose-950/95 text-rose-50'
            : toast.tone === 'success'
              ? 'border-emerald-500/40 bg-emerald-950/95 text-emerald-50'
              : 'border-zinc-700 bg-zinc-900/95 text-white dark:border-zinc-700 dark:bg-zinc-800/95'
        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg backdrop-blur ${toneClass}`}
          >
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="닫기"
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
