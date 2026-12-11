import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Hono } from 'hono'
import { routes } from '@xpaper/shared'
import { all, get, json, notification, parse, row, run, settings, today, unreadCount, type DB } from '../db/store.ts'
import { endpoint, invalid, now, Outcome } from '../http.ts'
import type { Agents } from '../agents/queue.ts'
import type { Connections } from '../agents/providers.ts'
import { presets } from '../agents/prompts.ts'
import { reconcile, storageUsage, type Paths } from '../ingest/storage.ts'
import { orderedPage } from './library.ts'

const require = createRequire(import.meta.url)
let piVersion = '1.9.1'
try {
  piVersion = (require('@earendil-works/pi-agent-core/package.json') as { version?: string }).version ?? piVersion
} catch { /* fallback when bundled */ }
let appVersion = '1.0.0'
try {
  appVersion = (require('../../package.json') as { version?: string }).version ?? appVersion
} catch { /* fallback */ }

function onboardingState(db: DB, hasRealAi: boolean) {
  const stored = parse<{ dismissed?: boolean }>(get<{ value: string }>(db, "SELECT value FROM settings WHERE key='onboarding'")?.value ?? null, {})
  const papersCount = row(db, 'SELECT count(*) AS total FROM papers').total as number
  const hasReading = Boolean(get(db, "SELECT 1 FROM papers WHERE status='ready' AND (read_seq>0 OR revealed_seq>0) LIMIT 1"))
  const hasAnnotation = Boolean(get(db, "SELECT 1 FROM likes LIMIT 1") || get(db, "SELECT 1 FROM posts WHERE author_type='user' LIMIT 1"))
  return {
    dismissed: Boolean(stored.dismissed),
    steps: {
      has_paper: papersCount > 0,
      has_reading: hasReading,
      has_annotation: hasAnnotation,
      has_real_ai: hasRealAi,
    },
  }
}

export function maintenance(db: DB, paths: Paths, opts: { old_jobs?: boolean; vacuum?: boolean } = { old_jobs: true }) {
  reconcile(db, paths)
  if (opts.old_jobs) db.transaction(() => {
    const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString()
    run(db, "DELETE FROM agent_jobs WHERE finished_at < ?", cutoff)
    run(db, "DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?", cutoff)
    run(db, 'DELETE FROM agent_usage WHERE day < ?', cutoff.slice(0, 10))
  })()
  const checkpoint = db.pragma('wal_checkpoint(PASSIVE)') as { busy: number; log: number; checkpointed: number }[]
  if (opts.vacuum && checkpoint[0]?.log === checkpoint[0]?.checkpointed && Number(db.pragma('freelist_count', { simple: true })) > 32) {
    db.pragma('incremental_vacuum(64)')
  }
}

export function services(app: Hono, db: DB, paths: Paths, agents: Agents, connections: Connections, instanceId: string | null = null) {
  app.get(routes.status.path, endpoint('status', async () => {
    const described = await Promise.all(connections.models.getProviders().map(provider => connections.describe(provider)))
    const configuredProviders = described
      .filter(provider => provider.configured)
      .map(({ id, name, kind, source, model_count }) => ({ id, name, kind, source, model_count }))
    const configuredIds = new Set(configuredProviders.map(provider => provider.id))
    const agentSummary = agents.inspectAgents(configuredIds)
    const papersCount = row(db, 'SELECT count(*) AS total FROM papers').total as number
    const readyPapersCount = row(db, "SELECT count(*) AS total FROM papers WHERE status='ready'").total as number
    const hasRealAi = agentSummary.active_configured_real > 0
    return {
      app_version: appVersion,
      node_version: process.version,
      pi_version: piVersion,
      instance_id: instanceId,
      data_dir: paths.root,
      credentials_path: join(paths.root, 'credentials.json'),
      db_version: Number(db.pragma('user_version', { simple: true }) ?? 0),
      papers_count: papersCount,
      ready_papers_count: readyPapersCount,
      configured_providers: configuredProviders,
      agents: {
        total: agentSummary.total,
        real: agentSummary.real,
        mock: agentSummary.mock,
        missing_model_ids: agentSummary.missing_model_ids,
      },
      onboarding: onboardingState(db, hasRealAi),
    }
  }))
  app.put(routes.updateOnboarding.path, endpoint('updateOnboarding', async ({ body }) => {
    run(db, "INSERT INTO settings VALUES('onboarding',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", json({ dismissed: body.dismissed }))
    const described = await Promise.all(connections.models.getProviders().map(provider => connections.describe(provider)))
    const configuredIds = new Set(described.filter(provider => provider.configured).map(provider => provider.id))
    const hasRealAi = agents.inspectAgents(configuredIds).active_configured_real > 0
    return onboardingState(db, hasRealAi)
  }))
  app.get(routes.today.path, endpoint('today', () => today(db)))
  app.get(routes.notifications.path, endpoint('notifications', ({ query }) => {
    const where = query.unread === undefined ? '' : query.unread ? ' WHERE read_at IS NULL' : ' WHERE read_at IS NOT NULL'
    const result = orderedPage(db, 'SELECT id,created_at AS sort_value FROM notifications' + where, [], query,
      ['notifications', query.unread, query.limit])
    return { ...result, unread_count: unreadCount(db), items: result.items.map(item => notification(db, item.id)) }
  }))
  app.post(routes.readNotifications.path, endpoint('readNotifications', ({ body }) => {
    const time = now()
    if ('all' in body) run(db, 'UPDATE notifications SET read_at=? WHERE read_at IS NULL', time)
    else run(db, 'UPDATE notifications SET read_at=? WHERE read_at IS NULL AND id IN (SELECT value FROM json_each(?))', time, json(body.ids))
    return { unread_count: unreadCount(db) }
  }))
  app.get(routes.storage.path, endpoint('storage', () => storageUsage(db, paths)))
  app.post(routes.cleanup.path, endpoint('cleanup', ({ body }) => {
    maintenance(db, paths, body)
    return storageUsage(db, paths)
  }))
  app.get(routes.settings.path, endpoint('settings', () => settings(db)))
  app.put(routes.updateSettings.path, endpoint('updateSettings', ({ body }) => {
    const existing = settings(db)
    const updated = {
      timeline: { ...existing.timeline, ...body.timeline }, shred: { ...existing.shred, ...body.shred },
      storage: { ...existing.storage, ...body.storage },
    }
    const { min, target, keep_max, hard_max } = updated.shred
    if (!(min <= target && target <= keep_max && keep_max <= hard_max)) invalid('분할 길이는 min ≤ target ≤ keep_max ≤ hard_max 순이어야 합니다.')
    run(db, "INSERT INTO settings VALUES('reader',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", json(updated))
    return updated
  }))

  app.get(routes.agents.path, endpoint('agents', () => ({ items: all<{ id: number }>(db, 'SELECT id FROM agents ORDER BY id').map(r => agents.get(r.id)) })))
  app.get(routes.presets.path, endpoint('presets', () => presets))
  app.post(routes.createAgent.path, endpoint('createAgent', ({ body }) => new Outcome(201, agents.save(body))))
  app.post(routes.applyProviderToMock.path, endpoint('applyProviderToMock', ({ body }) => ({
    updated: agents.applyProviderToMockAgents(body.provider, body.model),
  })))
  app.patch(routes.patchAgent.path, endpoint('patchAgent', ({ params: { id }, body }) => agents.save(body, id)))
  app.delete(routes.deleteAgent.path, endpoint('deleteAgent', ({ params: { id } }) => {
    agents.delete(id)
    return new Outcome(204)
  }))
  app.post(routes.testAgent.path, endpoint('testAgent', ({ params: { id } }) => agents.test(id)))
  app.get(routes.jobs.path, endpoint('jobs', ({ query }) => {
    const { paper_id, agent_id, status, limit } = query
    const filter: string[] = []
    const args: unknown[] = []
    if (paper_id) { filter.push('paper_id=?'); args.push(paper_id) }
    if (agent_id) { filter.push('agent_id=?'); args.push(agent_id) }
    if (status) { filter.push('status=?'); args.push(status) }
    const result = orderedPage(db, 'SELECT id,created_at AS sort_value FROM agent_jobs WHERE ' + (filter.join(' AND ') || '1'),
      args, query, ['jobs', paper_id, agent_id, status, limit])
    return { ...result, items: result.items.map(r => agents.job(r.id)) }
  }))
  app.get(routes.job.path, endpoint('job', ({ params: { id } }) => agents.job(id)))
  app.post(routes.cancelJob.path, endpoint('cancelJob', ({ params: { id } }) => agents.cancel(id)))
  app.post(routes.retryJob.path, endpoint('retryJob', ({ params: { id }, body }) => new Outcome(201, agents.retry(id, body.request_id))))
}
