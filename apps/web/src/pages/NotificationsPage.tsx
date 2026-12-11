import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Notification } from '@xpaper/shared'
import { AlertTriangle, Bell, Bot, CheckCheck, FileCheck2, Loader2 } from 'lucide-react'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { formatRelativeTime } from '../lib/format'
import { useUiStore } from '../lib/uiStore'
import { EmptyState } from '../components/common/EmptyState'

export function NotificationsPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setUnreadCount = useUiStore(s => s.setUnreadCount)
  const pushToast = useUiStore(s => s.pushToast)
  const [unreadOnly, setUnreadOnly] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.notifications(unreadOnly ? true : undefined),
    queryFn: async () => {
      const res = (
        await api.request('notifications', {
          query: { unread: unreadOnly ? 'true' : undefined, limit: '50' },
        })
      ).data
      setUnreadCount(res.unread_count)
      return res
    },
  })

  const markRead = useMutation({
    mutationFn: async (body: { all: true } | { ids: number[] }) =>
      (await api.request('readNotifications', { body })).data,
    onSuccess: res => {
      setUnreadCount(res.unread_count)
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    },
    onError: err => pushToast(formatApiError(err), 'error'),
  })

  const handleOpen = (n: Notification) => {
    if (!n.read_at) {
      markRead.mutate({ ids: [n.id] })
    }
    if (n.post_id) navigate(`/posts/${n.post_id}`)
    else navigate(`/papers/${n.paper_id}`)
  }

  const items = data?.items ?? []

  return (
    <div>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/80 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/90">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight">알림</h1>
          <p className="text-xs text-zinc-500">읽지 않음 {data?.unread_count ?? 0}개</p>
        </div>

        <button
          type="button"
          disabled={!data?.unread_count || markRead.isPending}
          onClick={() => markRead.mutate({ all: true })}
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <CheckCheck className="h-3.5 w-3.5" />
          모두 읽음
        </button>
      </header>

      <div className="flex border-b border-zinc-200/80 dark:border-zinc-800/80">
        <button
          type="button"
          onClick={() => setUnreadOnly(false)}
          className={`flex-1 py-2.5 text-xs font-bold ${
            !unreadOnly ? 'border-b-2 border-sky-500 text-sky-600 dark:text-sky-400' : 'text-zinc-500'
          }`}
        >
          전체
        </button>
        <button
          type="button"
          onClick={() => setUnreadOnly(true)}
          className={`flex-1 py-2.5 text-xs font-bold ${
            unreadOnly ? 'border-b-2 border-sky-500 text-sky-600 dark:text-sky-400' : 'text-zinc-500'
          }`}
        >
          읽지 않음
        </button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-14 text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" />}
          title="알림이 없어요"
          description="에이전트 답글이 도착하거나 논문 분석이 완료되면 여기에 표시됩니다."
        />
      ) : (
        <div>
          {items.map(n => {
            const unread = n.read_at === null
            const icon =
              n.type === 'agent_reply' ? (
                <Bot className="h-4 w-4 text-violet-500" />
              ) : n.type === 'paper_ready' ? (
                <FileCheck2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-500" />
              )
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => handleOpen(n)}
                className={`flex w-full items-start gap-3 border-b border-zinc-200/80 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 dark:border-zinc-800/80 dark:hover:bg-zinc-950 ${
                  unread ? 'bg-sky-50/40 dark:bg-sky-950/15' : ''
                }`}
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-900">
                  {n.agent?.avatar ? <span className="text-base">{n.agent.avatar}</span> : icon}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug text-zinc-900 dark:text-zinc-100">{n.text}</p>
                  <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
                    {n.agent && <span className="font-mono">@{n.agent.handle}</span>}
                    <span>{formatRelativeTime(n.created_at)}</span>
                  </div>
                </div>
                {unread && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-sky-500" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
