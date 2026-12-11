import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Modal } from '../common/Modal'
import {
  Bell,
  Bot,
  Globe,
  Heart,
  Home,
  Library,
  Monitor,
  MoreHorizontal,
  Moon,
  NotebookPen,
  Plug,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react'
import { useUiStore } from '../../lib/uiStore'
import { useStreamStore } from '../../lib/streamStore'
import { LOCALES, useI18n, type Locale, type MessageKey } from '../../lib/i18n'

const NAV_ITEMS: Array<{
  to: string
  labelKey: MessageKey
  icon: typeof Home
  end?: boolean
  badge?: boolean
}> = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/likes', labelKey: 'nav.likes', icon: Heart },
  { to: '/notes', labelKey: 'nav.notes', icon: NotebookPen },
  { to: '/library', labelKey: 'nav.library', icon: Library },
  { to: '/notifications', labelKey: 'nav.notifications', icon: Bell, badge: true },
  { to: '/agents', labelKey: 'nav.agents', icon: Bot },
  { to: '/connections', labelKey: 'nav.connections', icon: Plug },
  { to: '/search', labelKey: 'nav.search', icon: Search },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
]
const mobileTabs = ['/', '/library', '/likes', '/notes'].map(path => NAV_ITEMS.find(item => item.to === path)!)
const moreItems = NAV_ITEMS.filter(item => !mobileTabs.includes(item))

export function NavRail() {
  const { locale, setLocale, t } = useI18n()
  const unreadCount = useUiStore(s => s.unreadCount)
  const theme = useUiStore(s => s.theme)
  const cycleTheme = useUiStore(s => s.cycleTheme)
  const wsConnected = useStreamStore(s => s.wsConnected)
  const [moreOpen, setMoreOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => {
    if (!moreOpen) return
    const desktop = window.matchMedia('(min-width: 700px)')
    const dismissOnDesktop = () => { if (desktop.matches) setMoreOpen(false) }
    desktop.addEventListener('change', dismissOnDesktop)
    return () => desktop.removeEventListener('change', dismissOnDesktop)
  }, [moreOpen])
  const moreActive = moreItems.some(item => item.to === pathname)

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor
  const themeLabel =
    theme === 'dark'
      ? t('nav.theme.dark')
      : theme === 'light'
        ? t('nav.theme.light')
        : t('nav.theme.system')

  const cycleLocale = () => {
    const idx = LOCALES.findIndex(item => item.id === locale)
    setLocale(LOCALES[(idx + 1) % LOCALES.length].id)
  }
  const currentLocaleInfo = LOCALES.find(item => item.id === locale) ?? LOCALES[0]

  return (
    <>
      {/* Desktop / Tablet left rail (>= 700px) */}
      <aside className="sticky top-0 hidden h-screen shrink-0 flex-col justify-between px-2 py-4 min-[700px]:flex min-[700px]:w-[72px] min-[1200px]:w-[232px]">
        <div className="space-y-1">
          <NavLink
            to="/"
            className="mb-3 flex items-center gap-2.5 rounded-full px-3 py-2 text-zinc-950 transition-colors hover:bg-zinc-100 dark:text-white dark:hover:bg-zinc-900"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-950 font-mono text-sm font-black text-white dark:bg-white dark:text-zinc-950">
              PT
            </span>
            <span className="hidden text-lg font-extrabold tracking-tight min-[1200px]:inline">
              {t('app.name')}
            </span>
          </NavLink>

          <nav className="space-y-0.5" aria-label={t('nav.main')}>
            {NAV_ITEMS.map(item => {
              const Icon = item.icon
              const label = t(item.labelKey)
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  aria-label={label}
                  title={label}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex items-center justify-center gap-3.5 rounded-full px-3 py-2.5 text-[16px] transition-colors min-[1200px]:justify-start ${
                      isActive
                        ? 'font-bold text-zinc-950 bg-zinc-100/90 dark:bg-zinc-900 dark:text-white'
                        : 'font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'
                    }`
                  }
                >
                  <span className="relative">
                    <Icon className="h-5 w-5" />
                    {item.badge && unreadCount > 0 && (
                      <span className="absolute -top-1.5 -right-2 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold text-white">
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </span>
                  <span className="hidden min-[1200px]:inline">{label}</span>
                </NavLink>
              )
            })}
          </nav>
        </div>

        <div className="space-y-1.5">
          <div className="hidden items-center gap-2 rounded-full px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 min-[1200px]:flex">
            <Globe className="h-4 w-4 shrink-0" />
            <select
              aria-label={t('nav.language')}
              value={locale}
              onChange={e => setLocale(e.target.value as Locale)}
              className="w-full cursor-pointer bg-transparent text-xs font-medium outline-none dark:bg-black"
            >
              {LOCALES.map(item => (
                <option key={item.id} value={item.id} className="bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={cycleLocale}
            title={`${t('nav.language')}: ${currentLocaleInfo.label}`}
            className="flex w-full items-center justify-center rounded-full px-2 py-2 text-[11px] font-bold text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900 min-[1200px]:hidden"
          >
            {currentLocaleInfo.short}
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            title={t('nav.theme.switch', { theme: themeLabel })}
            className="flex w-full items-center justify-center gap-2.5 rounded-full px-3 py-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900 min-[1200px]:justify-start"
          >
            <ThemeIcon className="h-4 w-4 shrink-0" />
            <span className="hidden min-[1200px]:inline">
              {t('nav.theme')}: {themeLabel}
            </span>
          </button>

          <div
            className="flex items-center justify-center gap-2 px-3 text-[11px] text-zinc-400 min-[1200px]:justify-start"
            title={wsConnected ? t('nav.ws.connected') : t('nav.ws.reconnecting')}
          >
            <span
              className={`h-2 w-2 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`}
            />
            <span className="hidden min-[1200px]:inline">
              {wsConnected ? t('nav.ws.connected') : t('nav.ws.waiting')}
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile bottom tab bar (< 700px) */}
      <nav
        aria-label={t('nav.bottom')}
        className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-zinc-200 bg-white/95 px-1 py-1.5 backdrop-blur dark:border-zinc-800 dark:bg-black/95 min-[700px]:hidden"
      >
        {mobileTabs.map(item => {
          const Icon = item.icon
          const label = t(item.labelKey)
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `relative flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[10px] font-medium ${
                  isActive
                    ? 'text-sky-500'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </NavLink>
          )
        })}
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          onClick={() => setMoreOpen(true)}
          className={`relative flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[10px] font-medium ${
            moreActive ? 'text-sky-500' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <MoreHorizontal className="h-5 w-5" />
          {unreadCount > 0 && (
            <span
              className="absolute top-0 right-1 rounded-full bg-sky-500 px-1 text-[9px] text-white"
              aria-label={t('nav.unreadNotifications', { count: unreadCount })}
            >
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
          {t('common.more')}
        </button>
      </nav>
      {moreOpen && (
        <Modal label={t('common.more')} className="flex items-end bg-black/45" onClose={() => setMoreOpen(false)}>
          <div className="max-h-[85dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:bg-zinc-950">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-base font-bold">{t('common.more')}</h2>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label={t('common.close')} className="rounded-full p-2">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label={t('nav.moreMenu')}>
              {moreItems.map(item => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${
                        isActive ? 'font-bold text-sky-500' : 'hover:bg-zinc-100 dark:hover:bg-zinc-900'
                      }`
                    }
                  >
                    <Icon className="h-5 w-5" />
                    {t(item.labelKey)}
                    {item.badge && unreadCount > 0 && (
                      <span className="ml-auto rounded-full bg-sky-500 px-2 text-xs text-white">{unreadCount}</span>
                    )}
                  </NavLink>
                )
              })}
            </nav>
            <div className="mt-2 flex items-center gap-3 border-t border-zinc-200 px-3 py-2.5 text-sm dark:border-zinc-800">
              <Globe className="h-5 w-5 shrink-0" />
              <select
                aria-label={t('nav.language')}
                value={locale}
                onChange={e => setLocale(e.target.value as Locale)}
                className="w-full bg-transparent text-sm outline-none"
              >
                {LOCALES.map(item => (
                  <option key={item.id} value={item.id} className="bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={cycleTheme}
              className="flex w-full items-center gap-3 rounded-lg border-t border-zinc-200 px-3 py-2.5 text-sm dark:border-zinc-800"
            >
              <ThemeIcon className="h-5 w-5" />
              {t('nav.theme.change', { theme: themeLabel })}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
