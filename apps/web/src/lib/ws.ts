import { ServerFrame, type BusinessEvent, type Paper, type Post, type TimelinePage } from '@xpaper/shared'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { api } from './api'
import { queryKeys } from './queryKeys'
import { useLoginStore } from './loginStore'
import { evictPaperPdf } from './pdfRenderer'
import { useStreamStore } from './streamStore'
import { useUiStore } from './uiStore'

type ThreadCache = { root: Post; siblings: Post[]; replies: Post[] }

const inFlightResync = new Set<number>()

export async function syncJobStream(
  jobId: number,
  postId: number,
  revision: number,
  queryClient: QueryClient,
  attempt = 0,
): Promise<void> {
  if (inFlightResync.has(jobId) && attempt === 0) return
  inFlightResync.add(jobId)
  const store = useStreamStore.getState()
  store.beginSync(postId, jobId, revision)
  try {
    const { data: job } = await api.request('job', { params: { id: String(jobId) } })
    const entry = useStreamStore.getState().applySnapshot(job)
    if (entry?.terminal) {
      await queryClient.invalidateQueries({ queryKey: ['thread'] })
      await queryClient.invalidateQueries({ queryKey: ['jobs'] })
      await queryClient.invalidateQueries({ queryKey: ['timeline', job.paper_id] })
      useStreamStore.getState().clearStream(postId)
      return
    }
    if (entry?.needsRefetch && attempt < 3) {
      inFlightResync.delete(jobId)
      await syncJobStream(jobId, postId, revision, queryClient, attempt + 1)
    }
  } catch {
    // Will retry on next event or reconnect
  } finally {
    inFlightResync.delete(jobId)
  }
}

function upsertPostInThread(data: ThreadCache | undefined, post: Post): ThreadCache | undefined {
  if (!data) return data
  if (data.root.id === post.id) {
    return {
      ...data,
      root: post,
      siblings: data.siblings.map(s => (s.id === post.id ? post : s)),
    }
  }
  const siblingIdx = data.siblings.findIndex(s => s.id === post.id)
  if (siblingIdx >= 0) {
    const siblings = [...data.siblings]
    siblings[siblingIdx] = post
    return { ...data, siblings }
  }
  if (post.root_id === data.root.id) {
    const idx = data.replies.findIndex(r => r.id === post.id)
    if (idx >= 0) {
      const replies = [...data.replies]
      replies[idx] = post
      return { ...data, replies }
    }
    return {
      ...data,
      root: { ...data.root, reply_count: data.root.reply_count + 1 },
      replies: [...data.replies, post].sort(
        (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
      ),
    }
  }
  return data
}

function updatePostInTimeline(
  data: InfiniteData<TimelinePage> | undefined,
  post: Post,
): InfiniteData<TimelinePage> | undefined {
  if (!data) return data
  let changed = false
  const pages = data.pages.map(page => ({
    ...page,
    batches: page.batches.map(batch => ({
      ...batch,
      posts: batch.posts.map(item => {
        if (item.id === post.id) {
          changed = true
          return post
        }
        return item
      }),
    })),
    agent_threads: page.agent_threads?.map(thread => ({
      ...thread,
      posts: thread.posts.map(item => {
        if (item.id === post.id) {
          changed = true
          return post
        }
        return item
      }),
    })),
  }))
  return changed ? { ...data, pages } : data
}

function bumpReplyCountInTimeline(
  data: InfiniteData<TimelinePage> | undefined,
  rootId: number,
  delta: number,
): InfiniteData<TimelinePage> | undefined {
  if (!data) return data
  let changed = false
  const pages = data.pages.map(page => ({
    ...page,
    batches: page.batches.map(batch => ({
      ...batch,
      posts: batch.posts.map(item => {
        if (item.id === rootId) {
          changed = true
          return { ...item, reply_count: Math.max(0, item.reply_count + delta) }
        }
        return item
      }),
    })),
  }))
  return changed ? { ...data, pages } : data
}

function handleBusinessEvent(event: BusinessEvent, queryClient: QueryClient): void {
  const streamStore = useStreamStore.getState()
  const uiStore = useUiStore.getState()
  const loginStore = useLoginStore.getState()

  switch (event.type) {
    case 'provider.login': {
      loginStore.applyEvent(event.data, event.ts)
      if (event.data.state === 'done') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
        void queryClient.invalidateQueries({ queryKey: queryKeys.providerModels(event.data.provider_id) })
        void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
        void queryClient.invalidateQueries({ queryKey: queryKeys.status() })
        uiStore.pushToast(`${event.data.provider_id} 구독 계정이 연결되었습니다.`, 'success')
      } else if (event.data.state === 'error' && event.data.message) {
        uiStore.pushToast(`${event.data.provider_id} 로그인: ${event.data.message}`, 'error')
      }
      break
    }
    case 'paper.ingest': {
      streamStore.setIngest({
        paperId: event.data.paper_id,
        revision: event.data.revision,
        stage: event.data.stage,
        progress: event.data.progress,
      })
      break
    }
    case 'paper.updated': {
      const { paper } = event.data
      const previousRevision = queryClient.getQueryData<Paper>(queryKeys.paper(paper.id))?.revision
        ?? streamStore.ingest[paper.id]?.revision
      if (previousRevision !== undefined && previousRevision !== paper.revision) {
        void queryClient.invalidateQueries({ queryKey: ['references', String(paper.id)] })
        for (const key of ['post', 'thread', 'likes', 'notes', 'search', 'collections', 'collectionPosts', 'detachedRecords']) {
          void queryClient.invalidateQueries({ queryKey: [key] })
        }
      }
      queryClient.setQueryData(queryKeys.paper(paper.id), paper)
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
        void queryClient.invalidateQueries({ queryKey: ['paperBrief', String(paper.id)] })
      if (paper.status !== 'ingesting') {
        streamStore.clearIngest(paper.id)
      }
      if (paper.pdf_state === 'dropped') {
        evictPaperPdf(paper.id)
      }
      break
    }
    case 'post.created': {
      const { post } = event.data
      if (post.author_type === 'user') void queryClient.invalidateQueries({ queryKey: ['notes'] })
      if (post.author_type === 'agent' && post.kind === 'agent_thread') {
        if (post.status === 'done') {
          void queryClient.invalidateQueries({ queryKey: ['timeline', post.paper_id] })
        }
        break
      }
      if (post.root_id) {
        const key = queryKeys.thread(post.root_id)
        const existing = queryClient.getQueryData<ThreadCache>(key)
        const alreadyPresent = existing?.replies.some(r => r.id === post.id)
        queryClient.setQueryData<ThreadCache>(key, old => upsertPostInThread(old, post))
        if (!alreadyPresent) {
          queryClient.setQueriesData<InfiniteData<TimelinePage>>(
            { queryKey: ['timeline', post.paper_id] },
            old => bumpReplyCountInTimeline(old, post.root_id!, 1),
          )
        }
      }
      break
    }
    case 'post.updated': {
      const { post } = event.data
      void queryClient.invalidateQueries({ queryKey: ['notes'] })
      if (post.author_type === 'agent' && (post.status === 'done' || post.status === 'failed')) {
        streamStore.markTerminal(post.id, post.meta.job_id ?? undefined)
      }
      if (post.author_type === 'agent' && post.kind === 'agent_thread') {
        if (post.status === 'done') {
          void queryClient.invalidateQueries({ queryKey: ['timeline', post.paper_id] })
          streamStore.clearStream(post.id)
        } else if (post.status === 'failed') {
          streamStore.clearStream(post.id)
        }
        queryClient.setQueriesData<InfiniteData<TimelinePage>>(
          { queryKey: ['timeline', post.paper_id] },
          old => updatePostInTimeline(old, post),
        )
        void queryClient.invalidateQueries({ queryKey: ['likes'] })
        void queryClient.invalidateQueries({ queryKey: queryKeys.today() })
        break
      }
      if (post.root_id) {
        queryClient.setQueryData<ThreadCache>(queryKeys.thread(post.root_id), old =>
          upsertPostInThread(old, post),
        )
      } else {
        queryClient.setQueryData<ThreadCache>(queryKeys.thread(post.id), old =>
          upsertPostInThread(old, post),
        )
      }
      queryClient.setQueriesData<InfiniteData<TimelinePage>>(
        { queryKey: ['timeline', post.paper_id] },
        old => updatePostInTimeline(old, post),
      )
      if (post.author_type === 'agent' && (post.status === 'done' || post.status === 'failed')) {
        streamStore.clearStream(post.id)
      }
      void queryClient.invalidateQueries({ queryKey: ['likes'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.today() })
      break
    }
    case 'post.deleted': {
      void queryClient.invalidateQueries({ queryKey: ['notes'] })
      const { post_id, root_id, paper_id } = event.data
      streamStore.clearStream(post_id)
      queryClient.setQueryData<ThreadCache>(queryKeys.thread(root_id), old => {
        if (!old) return old
        const had = old.replies.some(r => r.id === post_id)
        return {
          ...old,
          root: had ? { ...old.root, reply_count: Math.max(0, old.root.reply_count - 1) } : old.root,
          replies: old.replies.filter(r => r.id !== post_id),
        }
      })
      queryClient.setQueriesData<InfiniteData<TimelinePage>>(
        { queryKey: ['timeline', paper_id] },
        old => bumpReplyCountInTimeline(old, root_id, -1),
      )
      void queryClient.invalidateQueries({ queryKey: ['timeline', paper_id] })
      void queryClient.invalidateQueries({ queryKey: ['likes'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.paper(paper_id) })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      break
    }
    case 'job.updated': {
      const { job } = event.data
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(job.id) })

      const trackedThreadJob = streamStore.updateAgentThreadJob(job.paper_id, job.id, {
        status: job.status,
        error: job.error,
        errorCode: job.error_code,
      })

      if (
        job.status === 'done' ||
        job.status === 'failed' ||
        job.status === 'cancelled' ||
        job.status === 'timeout'
      ) {
        streamStore.markTerminal(job.reply_post_id, job.id)
        void queryClient.invalidateQueries({ queryKey: queryKeys.agents() })
        void queryClient.invalidateQueries({ queryKey: ['thread'] })

        if (trackedThreadJob) {
          if (job.status === 'done') {
            streamStore.removeAgentThreadJob(job.paper_id, job.id)
            streamStore.bumpArrivedThreadPill(job.paper_id, trackedThreadJob.agentHandle)
            void queryClient.invalidateQueries({ queryKey: ['timeline', job.paper_id] })
          }
          streamStore.clearStream(job.reply_post_id)
          break
        }

        // Fetch final post if needed so UI never stays stuck on streaming
        void api
          .request('getPost', { params: { id: String(job.reply_post_id) } })
          .then(({ data: finalPost }) => {
            if (finalPost.author_type === 'agent' && finalPost.kind === 'agent_thread') {
              if (finalPost.status === 'done') {
                streamStore.bumpArrivedThreadPill(job.paper_id, finalPost.agent?.handle ?? null)
              }
              void queryClient.invalidateQueries({ queryKey: ['timeline', job.paper_id] })
            } else if (finalPost.root_id) {
              queryClient.setQueryData<ThreadCache>(queryKeys.thread(finalPost.root_id), old =>
                upsertPostInThread(old, finalPost),
              )
            }
            streamStore.clearStream(job.reply_post_id)
          })
          .catch(() => {
            streamStore.clearStream(job.reply_post_id)
          })
      }
      break
    }
    case 'job.delta': {
      const entry = streamStore.applyDelta(event.data)
      if (entry?.needsRefetch) {
        void syncJobStream(event.data.job_id, event.data.post_id, event.data.revision, queryClient)
      }
      break
    }
    case 'job.status': {
      streamStore.applyStatus(event.data)
      break
    }
    case 'notification.created': {
      uiStore.setUnreadCount(event.data.unread_count)
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      uiStore.pushToast(
        event.data.notification.text,
        event.data.notification.type.endsWith('failed') ? 'error' : 'info',
      )
      break
    }
  }
}

export class XPaperSocket {
  private ws: WebSocket | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  private closed = false
  private hasConnectedOnce = false
  private queryClient: QueryClient

  constructor(queryClient: QueryClient) {
    this.queryClient = queryClient
  }

  start(): void {
    this.closed = false
    this.connect()
  }

  stop(): void {
    this.closed = true
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.pingTimer = null
    this.reconnectTimer = null
    this.ws?.close()
    this.ws = null
  }

  private connect(): void {
    if (this.closed) return
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${protocol}//${location.host}/api/ws`
    const ws = new WebSocket(url)
    this.ws = ws

    ws.onopen = () => {
      const wasReconnect = this.hasConnectedOnce
      this.hasConnectedOnce = true
      this.attempt = 0
      useStreamStore.getState().setWsConnected(true)

      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }))
        }
      }, 30_000)

      if (wasReconnect) {
        // Re-sync active streams using documented subscribe -> buffer -> GET snapshot algorithm
        const activeStreams = Object.entries(useStreamStore.getState().streams)
        for (const [postIdStr, entry] of activeStreams) {
          if (!entry.terminal && entry.jobId > 0) {
            void syncJobStream(entry.jobId, Number(postIdStr), entry.revision, this.queryClient)
          }
        }
        void this.queryClient.invalidateQueries({ queryKey: ['notifications'] })
        void this.queryClient.invalidateQueries({ queryKey: queryKeys.today() })
        void this.queryClient.invalidateQueries({ queryKey: ['thread'] })
        void this.queryClient.invalidateQueries({ queryKey: ['papers'] })
        for (const key of ['paper', 'paperBrief', 'post', 'likes', 'notes', 'references', 'collectionPosts', 'detachedRecords']) {
          void this.queryClient.invalidateQueries({ queryKey: [key] })
        }
        void this.queryClient.invalidateQueries({ queryKey: queryKeys.providers() })
      }
    }

    ws.onmessage = event => {
      try {
        const raw = JSON.parse(String(event.data))
        const frame = ServerFrame.parse(raw)
        if (frame.type === 'pong') return
        handleBusinessEvent(frame, this.queryClient)
      } catch {
        // Ignore malformed frames
      }
    }

    ws.onclose = () => {
      useStreamStore.getState().setWsConnected(false)
      if (this.pingTimer) {
        clearInterval(this.pingTimer)
        this.pingTimer = null
      }
      if (!this.closed) {
        const delay = Math.min(1000 * 2 ** this.attempt, 15_000)
        this.attempt += 1
        this.reconnectTimer = setTimeout(() => this.connect(), delay)
      }
    }

    ws.onerror = () => {
      // onclose handles reconnect
    }
  }
}
