import Database from 'better-sqlite3'
import { join } from 'node:path'
import { Agent, Collection, JobSummary, Notification, Paper, Post, Settings, defaultSettings, emptyPostMeta } from '@xpaper/shared'
import { abstractMigration, citationReviewMigration, privatePaperMigration, citationKeyMigration, detachedCollectionMigration, dailyReaderMigration, annotationMigration, initialMigration, round2Migration } from './migration.ts'
import { missing, now, todayDate } from '../http.ts'
import { manualPageLabel } from './pageRanges.ts'
import type { PageRange, Source } from '@xpaper/shared'

const migrations = [initialMigration, round2Migration, annotationMigration, dailyReaderMigration,
  detachedCollectionMigration, citationKeyMigration, privatePaperMigration, citationReviewMigration, abstractMigration]
export const databaseVersion = migrations.length

export function migrateDatabase(db: Database.Database, target = databaseVersion) {
  const version = db.pragma('user_version', { simple: true })
  if (!Number.isInteger(target) || target > databaseVersion || typeof version !== 'number' || version < 0 || version > target)
    throw new Error('Unsupported database version')
  if (version < target) db.transaction(() => {
    for (const migration of migrations.slice(version, target)) db.exec(migration)
    db.pragma('user_version = ' + target)
  })()
}

export function database(dir: string) {
  const db = new Database(join(dir, 'xpaper.db'))
  db.pragma('auto_vacuum = INCREMENTAL')
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 3000')
  db.pragma('journal_size_limit = 67108864')
  try { migrateDatabase(db) } catch (error) {
    db.close()
    throw error
  }
  return db
}
export type DB = ReturnType<typeof database>
export type Row = Record<string, any>
export const all = <T = Row>(db: DB, sql: string, ...args: unknown[]) => db.prepare<unknown[], T>(sql).all(...args)
export const get = <T = Row>(db: DB, sql: string, ...args: unknown[]) => db.prepare<unknown[], T>(sql).get(...args)
export const row = <T = Row>(db: DB, sql: string, ...args: unknown[]) => get<T>(db, sql, ...args) ?? missing()
export const run = (db: DB, sql: string, ...args: unknown[]) => db.prepare(sql).run(...args)
export const insert = (db: DB, sql: string, ...args: unknown[]) => Number(run(db, sql, ...args).lastInsertRowid)
export const parse = <T>(value: string | null, fallback: T): T => value === null ? fallback : JSON.parse(value) as T
export const json = JSON.stringify
export function settings(db: DB) {
  return Settings.parse(parse(get(db, "SELECT value FROM settings WHERE key='reader'")?.value ?? null, defaultSettings))
}
export function today(db: DB) {
  const day = todayDate()
  return { day, likes: 0, batches: 0, ...get(db, 'SELECT likes,batches FROM daily_stats WHERE day=?', day) }
}
export function countToday(db: DB, field: 'likes' | 'batches') {
  run(db, 'INSERT INTO daily_stats(day,' + field + ') VALUES(?,1) ON CONFLICT(day) DO UPDATE SET ' + field + '=' + field + '+1', todayDate())
}
// Reading progress and list queries never need the stored full text or extraction record.
const paperSelect = `SELECT p.id,p.revision,p.title,p.authors,p.year,p.venue,p.doi,p.arxiv_id,p.citekey,
    p.abstract,p.lang,p.warnings,p.page_count,p.post_count,p.revealed_seq,p.read_seq,p.resume_seq,
    p.status,p.error,p.error_code,p.pdf_state,p.pdf_bytes,p.created_at,p.last_opened_at,p.finished_at,p.ai_policy,p.page_ranges,
    (SELECT count(*) FROM detached_records d WHERE d.paper_id=p.id) AS detached_count,
    (SELECT count(*) FROM likes l JOIN posts s ON s.id=l.post_id WHERE s.paper_id=p.id) AS like_count,
    (SELECT count(*) FROM posts s WHERE s.paper_id=p.id AND s.author_type!='paper') AS reply_count,
    (SELECT json_group_array(collection_id) FROM
      (SELECT collection_id FROM collection_papers WHERE paper_id=p.id ORDER BY collection_id)) AS collection_ids,
    CASE WHEN p.status='ready' AND p.revealed_seq>0 AND p.finished_at IS NULL THEN
      (SELECT json_object('post_id',s.id,'seq',s.seq,'section_title',o.title,'excerpt',substr(s.text,1,140),'page',json_extract(s.source,'$.page'))
        FROM posts s LEFT JOIN sections o ON o.id=s.section_id WHERE s.paper_id=p.id
        AND s.seq=coalesce(nullif(p.resume_seq,0),nullif(p.read_seq,0),1)) END AS resume
    FROM papers p`

function mapPaper(r: Row) {
  return Paper.parse({ ...r, resume: parse(r.resume, null), authors: parse(r.authors, []), warnings: parse(r.warnings, []), tags: [],
    page_ranges: parse(r.page_ranges, []), collection_ids: parse(r.collection_ids, []),
  })
}
export const paper = (db: DB, id: number) => mapPaper(row(db, paperSelect + ' WHERE p.id=?', id))
export function papers(db: DB, ids: number[]) {
  const byId = new Map(all(db, paperSelect + ' WHERE p.id IN (SELECT value FROM json_each(?))', json(ids))
    .map(r => [r.id, mapPaper(r)]))
  return ids.map(id => byId.get(id) ?? missing())
}
export function paperSummary(db: DB, id: number) {
  const r = row(db, 'SELECT id,title,authors,year,venue,doi,arxiv_id,citekey FROM papers WHERE id=?', id)
  return { id: r.id as number, title: r.title as string, authors: parse<string[]>(r.authors, []), year: r.year as number | null,
    venue: r.venue as string | null, doi: r.doi as string | null, arxiv_id: r.arxiv_id as string | null, citekey: r.citekey as string }
}
export function agentSummary(db: DB, id: number | null) {
  if (id === null) return null
  const r = get(db, 'SELECT handle,spec FROM agents WHERE id=?', id)
  if (!r) return null
  const spec = JSON.parse(r.spec)
  return { id, handle: r.handle, display_name: spec.display_name, avatar: spec.avatar }
}
export function tokensUsed(db: DB, id: number, day = todayDate()) {
  return row<{ total: number }>(db, `SELECT
    COALESCE((SELECT tokens FROM agent_usage WHERE agent_id=? AND day=?),0) +
    COALESCE((SELECT SUM(reserved) FROM agent_jobs WHERE agent_id=? AND budget_day=? AND status IN ('queued','running')),0)
    AS total`, id, day, id, day).total
}
export function agent(db: DB, id: number, hasKey: (provider: string) => boolean) {
  const r = row(db, 'SELECT * FROM agents WHERE id=?', id)
  const { api_key_env, ...spec } = JSON.parse(r.spec)
  return Agent.parse({ ...spec, id, created_at: r.created_at, has_api_key: spec.adapter === 'pi' && hasKey(spec.config.provider), tokens_used_today: tokensUsed(db, id) })
}
const postSelect = `SELECT s.*,p.revision,p.page_ranges,o.id AS section_id,o.title AS section_title,o.kind AS section_kind,
  l.post_id IS NOT NULL AS liked,l.note AS like_note,
  (SELECT count(*) FROM posts c WHERE c.root_id=s.id OR (s.root_id IS NOT NULL AND c.parent_id=s.id)) AS reply_count
  FROM posts s JOIN papers p ON p.id=s.paper_id LEFT JOIN sections o ON o.id=s.section_id LEFT JOIN likes l ON l.post_id=s.id`
function mapPost(db: DB, r: Row) {
  const { media, quotes, ...meta } = parse(r.meta, {}) as Record<string, unknown>
  const source = parse<Source | null>(r.source, null)
  const label = source && manualPageLabel(parse<PageRange[]>(r.page_ranges, []), source.page)
  if (source && label) {
    source.page_label = label
    source.page_label_manual = true
  }
  const common = { ...r, char_len: visibleLength(r.text), tags: [], source, media, quotes,
    meta: { ...emptyPostMeta, ...meta }, liked: Boolean(r.liked), agent: agentSummary(db, r.agent_id),
    section: r.section_id ? { id: r.section_id, title: r.section_title, kind: r.section_kind } : null,
    thread: r.thread_id ? { id: r.thread_id, pos: r.thread_pos, len: r.thread_len } : null,
  }
  return Post.parse(common)
}
import { charLen as visibleLength } from '@xpaper/shared'
export const post = (db: DB, id: number) => mapPost(db, row(db, postSelect + ' WHERE s.id=?', id))
export const posts = (db: DB, clause: string, ...args: unknown[]) =>
  all(db, postSelect + ' WHERE ' + clause, ...args).map(r => mapPost(db, r))
export function jobSummary(db: DB, id: number) {
  return JobSummary.parse(row(db, 'SELECT * FROM agent_jobs WHERE id=?', id))
}
export function collection(db: DB, id: number) {
  return Collection.parse(row(db, `SELECT c.*,
    (SELECT count(*) FROM collection_papers WHERE collection_id=c.id) AS paper_count,
    (SELECT count(*) FROM collection_posts WHERE collection_id=c.id) AS post_count
    FROM collections c WHERE c.id=?`, id))
}
export const unreadCount = (db: DB) => row<{ total: number }>(db, 'SELECT count(*) AS total FROM notifications WHERE read_at IS NULL').total
export function notification(db: DB, id: number) {
  const r = row(db, 'SELECT * FROM notifications WHERE id=?', id)
  return Notification.parse({ ...r, agent: agentSummary(db, r.agent_id) })
}
export function notify(db: DB, type: Notification['type'], paperId: number, text: string, postId: number | null = null, agentId: number | null = null) {
  const id = insert(db, 'INSERT INTO notifications(type,paper_id,post_id,agent_id,text,created_at) VALUES(?,?,?,?,?,?)',
    type, paperId, postId, agentId, text, now())
  return { notification: notification(db, id), unread_count: unreadCount(db) }
}


