import { create } from 'zustand'

export type ThemeMode = 'system' | 'light' | 'dark'

export interface ToastItem {
  id: string
  message: string
  tone: 'info' | 'success' | 'error'
}

function loadTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem('xpaper:theme')
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  } catch {
    // ignore
  }
  return 'system'
}

export function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return
  const isDark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', isDark)
}

interface UiStoreState {
  theme: ThemeMode
  toasts: ToastItem[]
  unreadCount: number
  outlineOpen: boolean
  lastPaperId: number | null
  sessionBatchesOpened: number
  sessionUnlikedBatches: number
  setTheme: (theme: ThemeMode) => void
  cycleTheme: () => void
  pushToast: (message: string, tone?: ToastItem['tone']) => void
  dismissToast: (id: string) => void
  setUnreadCount: (count: number) => void
  setOutlineOpen: (open: boolean) => void
  setLastPaperId: (id: number | null) => void
  recordBatchOpened: () => void
  recordLikeInSession: () => void
}

export const useUiStore = create<UiStoreState>((set, get) => ({
  theme: loadTheme(),
  toasts: [],
  unreadCount: 0,
  outlineOpen: false,
  lastPaperId: null,
  sessionBatchesOpened: 0,
  sessionUnlikedBatches: 0,
  setTheme: theme => {
    try {
      localStorage.setItem('xpaper:theme', theme)
    } catch {
      // ignore
    }
    applyThemeToDom(theme)
    set({ theme })
  },
  cycleTheme: () => {
    const order: ThemeMode[] = ['system', 'light', 'dark']
    const next = order[(order.indexOf(get().theme) + 1) % order.length]
    get().setTheme(next)
  },
  pushToast: (message, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    set(state => ({ toasts: [...state.toasts.slice(-3), { id, message, tone }] }))
    setTimeout(() => {
      get().dismissToast(id)
    }, 3600)
  },
  dismissToast: id => set(state => ({ toasts: state.toasts.filter(t => t.id !== id) })),
  setUnreadCount: unreadCount => set({ unreadCount }),
  setOutlineOpen: outlineOpen => set({ outlineOpen }),
  setLastPaperId: lastPaperId => set({ lastPaperId }),
  recordBatchOpened: () =>
    set(state => ({
      sessionBatchesOpened: state.sessionBatchesOpened + 1,
      sessionUnlikedBatches: state.sessionUnlikedBatches + 1,
    })),
  recordLikeInSession: () => set({ sessionUnlikedBatches: 0 }),
}))
