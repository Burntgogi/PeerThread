import { create } from 'zustand'
import type { AgentThread, Job } from '@xpaper/shared'

export interface StreamDeltaInput {
  job_id: number
  post_id: number
  revision: number
  seq_no: number
  text: string
}

export interface StreamStatusInput {
  job_id: number
  post_id: number
  revision: number
  text: string
}

export interface StreamEntry {
  jobId: number
  revision: number
  text: string
  lastSeqNo: number
  statusText: string | null
  buffering: boolean
  buffer: Array<{ seq_no: number; text: string }>
  terminal: boolean
  needsRefetch: boolean
}

export type StreamMap = Record<number, StreamEntry>

export interface IngestState {
  paperId: number
  revision: number
  stage: 'extract' | 'structure' | 'shred' | 'index'
  progress: number
}

export interface ActiveAgentThreadJob {
  jobId: number
  placeholderPostId: number
  paperId: number
  agentHandle: string
  agentDisplayName: string
  agentAvatar: string | null
  kind: AgentThread['kind']
  status: Job['status']
  error: string | null
  errorCode: string | null
}

export interface ArrivedThreadPill {
  count: number
  latestHandle: string | null
}

const TERMINAL_JOB_STATUSES = new Set<Job['status']>(['done', 'failed', 'cancelled', 'timeout'])

function insertBuffered(
  buffer: Array<{ seq_no: number; text: string }>,
  item: { seq_no: number; text: string },
): Array<{ seq_no: number; text: string }> {
  if (buffer.some(existing => existing.seq_no === item.seq_no)) return buffer
  return [...buffer, item].sort((a, b) => a.seq_no - b.seq_no)
}

/**
 * Pure reducer: begin buffering deltas for a post/job before fetching GET /api/jobs/:id.
 */
export function reduceBeginSync(
  streams: StreamMap,
  postId: number,
  jobId: number,
  revision: number,
): StreamMap {
  const existing = streams[postId]
  const sameJob = existing && existing.jobId === jobId
  return {
    ...streams,
    [postId]: {
      jobId,
      revision,
      text: sameJob ? existing.text : '',
      lastSeqNo: sameJob ? existing.lastSeqNo : 0,
      statusText: sameJob ? existing.statusText : null,
      buffering: true,
      buffer: sameJob ? existing.buffer : [],
      terminal: false,
      needsRefetch: false,
    },
  }
}

/**
 * Pure reducer: apply a live or buffered `job.delta` event.
 * - If buffering, queue delta into sorted deduplicated buffer.
 * - If live and seq_no <= lastSeqNo, ignore duplicate.
 * - If live and seq_no === lastSeqNo + 1, append text and advance lastSeqNo.
 * - If live and seq_no > lastSeqNo + 1, gap detected -> buffer & set needsRefetch = true.
 */
export function reduceStreamDelta(streams: StreamMap, delta: StreamDeltaInput): StreamMap {
  const existing = streams[delta.post_id]
  if (existing && existing.terminal && existing.jobId === delta.job_id) {
    return streams
  }

  const base: StreamEntry =
    existing && existing.jobId === delta.job_id
      ? existing
      : {
          jobId: delta.job_id,
          revision: delta.revision,
          text: '',
          lastSeqNo: 0,
          statusText: null,
          buffering: false,
          buffer: [],
          terminal: false,
          needsRefetch: false,
        }

  if (base.buffering) {
    return {
      ...streams,
      [delta.post_id]: {
        ...base,
        buffer: insertBuffered(base.buffer, { seq_no: delta.seq_no, text: delta.text }),
      },
    }
  }

  if (delta.seq_no <= base.lastSeqNo) {
    return streams
  }

  if (delta.seq_no === base.lastSeqNo + 1) {
    return {
      ...streams,
      [delta.post_id]: {
        ...base,
        text: base.text + delta.text,
        lastSeqNo: delta.seq_no,
        statusText: null,
        needsRefetch: false,
      },
    }
  }

  // Gap detected: enter buffering mode and request snapshot refetch
  return {
    ...streams,
    [delta.post_id]: {
      ...base,
      buffering: true,
      needsRefetch: true,
      buffer: insertBuffered(base.buffer, { seq_no: delta.seq_no, text: delta.text }),
    },
  }
}

/**
 * Pure reducer: apply GET /api/jobs/:id snapshot.
 * - If terminal event already arrived for this job/post, discard stale snapshot.
 * - If job snapshot itself is terminal, mark terminal (caller fetches final Post).
 * - Otherwise replace text with partial_text, set lastSeqNo, and replay contiguous
 *   buffered deltas strictly greater than lastSeqNo. If a gap remains, flag needsRefetch.
 */
export function reduceJobSnapshot(streams: StreamMap, job: Job): StreamMap {
  const postId = job.reply_post_id
  const existing = streams[postId]

  if (existing && existing.terminal && existing.jobId === job.id) {
    return streams
  }

  if (TERMINAL_JOB_STATUSES.has(job.status)) {
    return {
      ...streams,
      [postId]: {
        jobId: job.id,
        revision: job.revision,
        text: existing?.text ?? '',
        lastSeqNo: job.last_seq_no,
        statusText: null,
        buffering: false,
        buffer: [],
        terminal: true,
        needsRefetch: false,
      },
    }
  }

  let text = job.partial_text ?? ''
  let lastSeqNo = job.last_seq_no
  const sorted = existing && existing.jobId === job.id
    ? [...existing.buffer].sort((a, b) => a.seq_no - b.seq_no)
    : []

  const remaining: Array<{ seq_no: number; text: string }> = []
  let gapDetected = false

  for (const item of sorted) {
    if (item.seq_no <= lastSeqNo) continue
    if (!gapDetected && item.seq_no === lastSeqNo + 1) {
      text += item.text
      lastSeqNo = item.seq_no
    } else {
      gapDetected = true
      remaining.push(item)
    }
  }

  return {
    ...streams,
    [postId]: {
      jobId: job.id,
      revision: job.revision,
      text,
      lastSeqNo,
      statusText: existing?.jobId === job.id ? existing.statusText : null,
      buffering: gapDetected,
      buffer: remaining,
      terminal: false,
      needsRefetch: gapDetected,
    },
  }
}

export function reduceStreamStatus(streams: StreamMap, status: StreamStatusInput): StreamMap {
  const existing = streams[status.post_id]
  if (existing && existing.terminal && existing.jobId === status.job_id) return streams
  const base: StreamEntry =
    existing && existing.jobId === status.job_id
      ? existing
      : {
          jobId: status.job_id,
          revision: status.revision,
          text: '',
          lastSeqNo: 0,
          statusText: null,
          buffering: false,
          buffer: [],
          terminal: false,
          needsRefetch: false,
        }

  return {
    ...streams,
    [status.post_id]: {
      ...base,
      statusText: status.text,
    },
  }
}

export function reduceMarkTerminal(streams: StreamMap, postId: number, jobId?: number): StreamMap {
  const existing = streams[postId]
  if (existing && jobId !== undefined && existing.jobId !== jobId) return streams
  return {
    ...streams,
    [postId]: {
      jobId: jobId ?? existing?.jobId ?? 0,
      revision: existing?.revision ?? 1,
      text: existing?.text ?? '',
      lastSeqNo: existing?.lastSeqNo ?? 0,
      statusText: null,
      buffering: false,
      buffer: [],
      terminal: true,
      needsRefetch: false,
    },
  }
}

export function reduceClearStream(streams: StreamMap, postId: number): StreamMap {
  if (!(postId in streams)) return streams
  const next = { ...streams }
  delete next[postId]
  return next
}

interface StreamStoreState {
  streams: StreamMap
  ingest: Record<number, IngestState>
  agentThreadJobs: Record<number, ActiveAgentThreadJob[]>
  arrivedThreadPill: Record<number, ArrivedThreadPill>
  wsConnected: boolean
  beginSync: (postId: number, jobId: number, revision: number) => void
  applyDelta: (delta: StreamDeltaInput) => StreamEntry | undefined
  applySnapshot: (job: Job) => StreamEntry | undefined
  applyStatus: (status: StreamStatusInput) => void
  markTerminal: (postId: number, jobId?: number) => void
  clearStream: (postId: number) => void
  setIngest: (info: IngestState) => void
  clearIngest: (paperId: number) => void
  addAgentThreadJob: (job: ActiveAgentThreadJob) => void
  updateAgentThreadJob: (
    paperId: number,
    jobId: number,
    patch: Partial<Pick<ActiveAgentThreadJob, 'status' | 'error' | 'errorCode' | 'jobId'>>,
  ) => ActiveAgentThreadJob | undefined
  removeAgentThreadJob: (paperId: number, jobId: number) => void
  bumpArrivedThreadPill: (paperId: number, handle?: string | null) => void
  clearArrivedThreadPill: (paperId: number) => void
  setWsConnected: (connected: boolean) => void
}

export const useStreamStore = create<StreamStoreState>((set, get) => ({
  streams: {},
  ingest: {},
  agentThreadJobs: {},
  arrivedThreadPill: {},
  wsConnected: false,
  beginSync: (postId, jobId, revision) =>
    set(state => ({ streams: reduceBeginSync(state.streams, postId, jobId, revision) })),
  applyDelta: delta => {
    set(state => ({ streams: reduceStreamDelta(state.streams, delta) }))
    return get().streams[delta.post_id]
  },
  applySnapshot: job => {
    set(state => ({ streams: reduceJobSnapshot(state.streams, job) }))
    return get().streams[job.reply_post_id]
  },
  applyStatus: status =>
    set(state => ({ streams: reduceStreamStatus(state.streams, status) })),
  markTerminal: (postId, jobId) =>
    set(state => ({ streams: reduceMarkTerminal(state.streams, postId, jobId) })),
  clearStream: postId =>
    set(state => ({ streams: reduceClearStream(state.streams, postId) })),
  setIngest: info =>
    set(state => ({ ingest: { ...state.ingest, [info.paperId]: info } })),
  clearIngest: paperId =>
    set(state => {
      if (!(paperId in state.ingest)) return state
      const next = { ...state.ingest }
      delete next[paperId]
      return { ingest: next }
    }),
  addAgentThreadJob: job =>
    set(state => {
      const list = state.agentThreadJobs[job.paperId] ?? []
      const filtered = list.filter(j => j.jobId !== job.jobId && j.placeholderPostId !== job.placeholderPostId)
      return {
        agentThreadJobs: {
          ...state.agentThreadJobs,
          [job.paperId]: [job, ...filtered],
        },
      }
    }),
  updateAgentThreadJob: (paperId, jobId, patch) => {
    let matched: ActiveAgentThreadJob | undefined
    set(state => {
      const list = state.agentThreadJobs[paperId]
      if (!list) return state
      let changed = false
      const nextList = list.map(item => {
        if (item.jobId !== jobId) return item
        changed = true
        matched = { ...item, ...patch }
        return matched
      })
      if (!changed) return state
      return {
        agentThreadJobs: {
          ...state.agentThreadJobs,
          [paperId]: nextList,
        },
      }
    })
    return matched
  },
  removeAgentThreadJob: (paperId, jobId) =>
    set(state => {
      const list = state.agentThreadJobs[paperId]
      if (!list) return state
      const nextList = list.filter(j => j.jobId !== jobId)
      const nextMap = { ...state.agentThreadJobs }
      if (nextList.length === 0) delete nextMap[paperId]
      else nextMap[paperId] = nextList
      return { agentThreadJobs: nextMap }
    }),
  bumpArrivedThreadPill: (paperId, handle) =>
    set(state => {
      const prev = state.arrivedThreadPill[paperId]
      return {
        arrivedThreadPill: {
          ...state.arrivedThreadPill,
          [paperId]: {
            count: (prev?.count ?? 0) + 1,
            latestHandle: handle ?? prev?.latestHandle ?? null,
          },
        },
      }
    }),
  clearArrivedThreadPill: paperId =>
    set(state => {
      if (!(paperId in state.arrivedThreadPill)) return state
      const next = { ...state.arrivedThreadPill }
      delete next[paperId]
      return { arrivedThreadPill: next }
    }),
  setWsConnected: connected => set({ wsConnected: connected }),
}))
