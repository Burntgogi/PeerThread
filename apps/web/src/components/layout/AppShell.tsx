import { useEffect } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { queryKeys } from '../../lib/queryKeys'
import { applyThemeToDom, useUiStore } from '../../lib/uiStore'
import { XPaperSocket } from '../../lib/ws'
import { NavRail } from './NavRail'
import { RightPanel } from './RightPanel'
import { ToastContainer } from '../common/ToastContainer'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function AppShell() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const theme = useUiStore(s => s.theme)
  const setUnreadCount = useUiStore(s => s.setUnreadCount)
  const setOutlineOpen = useUiStore(s => s.setOutlineOpen)

  // Apply system theme changes
  useEffect(() => {
    applyThemeToDom(theme)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = () => {
      if (useUiStore.getState().theme === 'system') applyThemeToDom('system')
    }
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }, [theme])

  // Start WebSocket connection once
  useEffect(() => {
    const socket = new XPaperSocket(queryClient)
    socket.start()
    return () => socket.stop()
  }, [queryClient])

  // Bootstrap unread notification count
  const { data: notifBoot } = useQuery({
    queryKey: queryKeys.notifications(true),
    queryFn: async () => (await api.request('notifications', { query: { unread: 'true', limit: '1' } })).data,
    staleTime: 30_000,
  })
  useEffect(() => {
    if (notifBoot) setUnreadCount(notifBoot.unread_count)
  }, [notifBoot, setUnreadCount])

  // Global keyboard shortcuts: `/` search, `Esc` close drawer, `G` -> `H` home
  useEffect(() => {
    let gPressedAt = 0
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Escape') {
        setOutlineOpen(false)
        return
      }
      if (isEditableTarget(e.target)) return
      if (e.key === '/') {
        e.preventDefault()
        navigate('/search')
        return
      }
      if (e.key.toLowerCase() === 'g') {
        gPressedAt = Date.now()
        return
      }
      if (e.key.toLowerCase() === 'h' && Date.now() - gPressedAt < 900) {
        gPressedAt = 0
        navigate('/')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, setOutlineOpen])

  return (
    <div className="min-h-screen bg-white text-zinc-950 dark:bg-black dark:text-zinc-100">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:p-3 focus:text-zinc-950">
        본문으로 건너뛰기
      </a>
      <div className="mx-auto flex max-w-[1160px] justify-center">
        <NavRail />
        <main id="main-content" tabIndex={-1} className="min-h-screen min-w-0 w-full max-w-[600px] border-x border-zinc-200/80 pb-20 dark:border-zinc-800/80 min-[700px]:pb-6">
          <Outlet />
        </main>
        <RightPanel />
      </div>
      <ToastContainer />
    </div>
  )
}
