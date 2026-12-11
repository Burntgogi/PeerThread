import { createHash, randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hono } from 'hono'
import { reattach, withCandidates } from '../ingest/reattach.ts'
import { post as readPost } from '../db/store.ts'
import { routes, type Batch, type Paper } from '@xpaper/shared'
import {
  all, collection, countToday, get, insert, json, paper, papers, posts, row, run, settings, today, type DB, type Row,
} from '../db/store.ts'
import { conflict, cursorValue, endpoint, invalid, now, Outcome, paginate, type Emit } from '../http.ts'
import { keepOriginal, pdfResponse, receivePdf, regular, removeOriginal, type Paths } from '../ingest/storage.ts'
import { buildSampleGuidePdf } from '../ingest/samplePdf.ts'
import type { Ingest } from '../ingest/ingest.ts'
import type { Agents } from '../agents/queue.ts'
import { orderedPageRanges } from '../db/pageRanges.ts'
import { readAbstract, type AbstractKind } from '../db/briefAbstract.ts'

export function orderedPage<T extends Row>(db: DB, sql: string, args: unknown[], query: { cursor?: string; limit: number },
  key: unknown, ascending = false) {
  const cursor = cursorValue(query.cursor, key)
  if (cursor && (cursor.length !== 2 || typeof cursor[1] !== 'number')) invalid()
  const direction = ascending ? 'ASC' : 'DESC'
  const op = ascending ? '>' : '<'
  const rows = all<T>(db, 'SELECT * FROM (' + sql + ')' +
    (cursor ? ' WHERE (sort_value,id) ' + op + ' (?,?)' : '') +
    ' ORDER BY sort_value ' + direction + ',id ' + direction + ' LIMIT ?',
  ...args, ...(cursor ?? []), query.limit + 1)
  return paginate(rows, query.limit, key, r => [r.sort_value, r.id])
}

export function descendants(id: number, recursive = true) {
  return recursive
    ? { sql: 'WITH RECURSIVE tree(id) AS (SELECT ? UNION ALL SELECT c.id FROM collections c JOIN tree t ON c.parent_id=t.id) SELECT id FROM tree', args: [id] }
    : { sql: 'SELECT ?', args: [id] }
}
function ready(item: Paper, revision?: number) {
  if (revision !== undefined && item.revision !== revision) conflict('stale_revision', '논문 세대가 변경되었습니다.')
  if (item.status !== 'ready') conflict('paper_not_ready', '논문 분석이 완료되면 다시 시도해 주세요.')
  return item
}
const batchPosts = (db: DB, id: number, batch: Batch) =>
  posts(db, 's.paper_id=? AND s.seq BETWEEN ? AND ? ORDER BY s.seq', id, batch.first_seq, batch.last_seq)

function boundary(db: DB, p: Paper, start: number, size: number) {
  let last = Math.min(start + size - 1, p.post_count)
  const end = row(db, 'SELECT kind,thread_pos,thread_len FROM posts WHERE paper_id=? AND seq=?', p.id, last)
  last = Math.min(last + Math.min(end.thread_len - end.thread_pos, 5), p.post_count)
  if (last > start && last < p.post_count && get(db, 'SELECT kind FROM posts WHERE paper_id=? AND seq=?', p.id, last)?.kind === 'heading') last--
  return { first_seq: start, last_seq: last }
}

function artifactLinks(db: DB, id: number) {
  const sources = all<{ seq: number; text: string }>(db, `SELECT s.seq,s.text FROM posts s JOIN sections o ON o.id=s.section_id
    WHERE s.paper_id=? AND s.seq IS NOT NULL AND o.kind!='references' AND instr(s.text,'https://')>0 ORDER BY s.seq LIMIT 100`, id)
  const links = new Map<string, { url: string; seq: number }>()
  for (const source of sources) {
    for (const match of source.text.matchAll(/https:\/\/[^\s<>"\])}]+/gu)) {
      const url = URL.parse(match[0].replace(/[.,;:!?'’”]+$/gu, ''))
      if (!url || url.username || url.password || url.port) continue
      const supported = ['github.com', 'gitlab.com', 'bitbucket.org', 'huggingface.co', 'zenodo.org', 'osf.io', 'figshare.com', 'openreview.net']
      if (!supported.includes(url.hostname) || url.pathname === '/') continue
      url.search = ''
      url.hash = ''
      if (!links.has(url.href)) links.set(url.href, { url: url.href, seq: source.seq })
      if (links.size === 12) return [...links.values()]
    }
  }
  return [...links.values()]
}

export function library(app: Hono, db: DB, paths: Paths, ingest: Ingest, agents: Agents, emit: Emit) {
  const hasOriginal = (sha256: string) => Boolean(regular(paths.pdf(sha256)))
  function ingestSavedPdf(upload: { path: string; filename: string; bytes: number; sha: string; collectionId?: number }) {
    let id: number
    let status: number
    let reattached = false
    try {
      const prior = get(db, 'SELECT id,status,pdf_state FROM papers WHERE sha256=?', upload.sha)
      if (upload.collectionId !== undefined) collection(db, upload.collectionId)
      reattached = Boolean(prior && (prior.pdf_state === 'dropped' || !hasOriginal(upload.sha)))
      keepOriginal(paths, upload.sha, upload.path, upload.bytes)
      const saved = db.transaction(() => {
        const duplicate = Boolean(prior)
        const title = upload.filename.replace(/\.pdf$/iu, '') || '제목 없는 논문'
        const paperId = prior?.id ?? insert(db, "INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,revision) VALUES(?,?,'ingesting',?,?,2)",
          upload.sha, title, upload.bytes, now())
        if (prior) {
          run(db, "UPDATE papers SET pdf_state='kept',pdf_bytes=? WHERE id=?", upload.bytes, paperId)
          if (prior.status === 'failed') run(db, "UPDATE papers SET status='ingesting',revision=max(revision,2),error=NULL,error_code=NULL WHERE id=?", paperId)
        }
        if (upload.collectionId) run(db, 'INSERT OR IGNORE INTO collection_papers VALUES(?,?,?)', upload.collectionId, paperId, now())
        return { id: paperId as number, status: duplicate ? 200 : 202 }
      })()
      id = saved.id
      status = saved.status
    } catch (error) {
      if (!get(db, "SELECT 1 FROM papers WHERE sha256=? AND pdf_state='kept'", upload.sha)) {
        try { removeOriginal(paths, upload.sha) } catch { /* maintenance reconciles */ }
      }
      throw error
    } finally { rmSync(upload.path, { force: true }) }
    const value = paper(db, id)
    emit('paper.updated', { paper: value })
    ingest.pump()
    return new Outcome(status, { paper: value, duplicate: status === 200, ...(reattached ? { reattached } : {}) })
  }
  app.post(routes.createSamplePaper.path, endpoint('createSamplePaper', async () => {
    const buffer = buildSampleGuidePdf()
    const sha = createHash('sha256').update(buffer).digest('hex')
    const tempPath = join(paths.tmp, randomUUID() + '.part')
    writeFileSync(tempPath, buffer, { flag: 'wx' })
    return ingestSavedPdf({
      path: tempPath,
      filename: 'X_paper-Quickstart-Guide.pdf',
      bytes: buffer.length,
      sha,
    })
  }))
  app.post(routes.uploadPaper.path, endpoint('uploadPaper', async (_, c) => {
    const upload = await receivePdf(c.req.raw, paths)
    return ingestSavedPdf(upload)
  }))
  app.get(routes.listPapers.path, endpoint('listPapers', ({ query }) => {
    const { collection_id, recursive, status, state, q, sort, limit } = query
    const filters: string[] = []
    const args: unknown[] = []
    if (collection_id) {
      collection(db, collection_id)
      const tree = descendants(collection_id, recursive)
      filters.push('p.id IN (SELECT paper_id FROM collection_papers WHERE collection_id IN (' + tree.sql + '))')
      args.push(...tree.args)
    }
    if (status) { filters.push('p.status=?'); args.push(status) }
    if (state) filters.push({
      unread: 'p.revealed_seq=0 AND p.finished_at IS NULL', reading: 'p.revealed_seq>0 AND p.finished_at IS NULL', finished: 'p.finished_at IS NOT NULL',
    }[state])
    if (q) {
      filters.push("instr(lower(p.title || ' ' || p.authors),lower(?))>0")
      args.push(q)
    }
    const order = { recent: 'COALESCE(p.last_opened_at,p.created_at)', created: 'p.created_at',
      title: 'lower(p.title)', progress: 'COALESCE(p.read_seq*1.0/NULLIF(p.post_count,0),0)' }[sort]
    const page = orderedPage(db, 'SELECT p.id,' + order + ' AS sort_value FROM papers p WHERE ' + (filters.join(' AND ') || '1'),
      args, query, ['papers', collection_id, recursive, status, state, q, sort, limit], sort === 'title')
    return { ...page, items: papers(db, page.items.map(item => item.id)) }
  }))
  app.get(routes.getPaper.path, endpoint('getPaper', ({ params }) => paper(db, params.id)))
  app.post(routes.reanalyzePaper.path, endpoint('reanalyzePaper', ({ params: { id }, body }) => {
    const item = ready(paper(db, id), body.revision)
    if (item.pdf_state !== 'kept') conflict('pdf_dropped', '같은 PDF를 다시 첨부한 뒤 분석해 주세요.')
    if (get(db, "SELECT 1 FROM agent_jobs WHERE paper_id=? AND status IN ('running','queued')", id)) {
      conflict('jobs_active', '진행 중인 에이전트 작업이 끝난 뒤 다시 분석해 주세요.')
    }
    run(db, "UPDATE papers SET status='ingesting',error=NULL,error_code=NULL WHERE id=?", id)
    const pending = paper(db, id)
    emit('paper.updated', { paper: pending })
    ingest.pump()
    return new Outcome(202, pending)
  }))
  app.get(routes.detachedRecords.path, endpoint('detachedRecords', ({ params: { id }, query }) => {
    row(db, 'SELECT id FROM papers WHERE id=?', id)
    const page = orderedPage(db, 'SELECT *, created_at AS sort_value FROM detached_records WHERE paper_id=?', [id],
      query, ['detachedRecords', id, query.limit])
    return query.with_candidates ? { ...page, items: withCandidates(db, id, page.items) } : page
  }))
  app.post(routes.reattach.path, endpoint('reattach', ({ params: { id, record_id }, body }) => {
    const createdId = reattach(db, id, record_id, body.post_id, body.revision, body.merge_like)
    if (createdId) emit('post.created', { post: readPost(db, createdId) })
    emit('post.updated', { post: readPost(db, body.post_id) })
    const result = paper(db, id)
    emit('paper.updated', { paper: result })
    return result
  }))
  app.patch(routes.patchPaper.path, endpoint('patchPaper', ({ params, body }) => {
    const existing = paper(db, params.id)
    if (body.page_ranges) body.page_ranges = orderedPageRanges(body.page_ranges, existing.page_count)
    if (body.citekey && (get(db, 'SELECT 1 FROM papers WHERE lower(citekey)=lower(?) AND id!=?', body.citekey, params.id) ||
      /^xp-\d+$/i.test(body.citekey) && body.citekey !== 'xp-' + params.id))
      conflict('citekey_taken', '이미 사용 중이거나 기본 키 생성에 예약된 인용 키입니다.')
    const entries = Object.entries(body)
    if (entries.length) run(db, 'UPDATE papers SET ' + entries.map(([field]) => field + '=?').join(',') + ' WHERE id=?',
      ...entries.map(([key, value]) => key === 'authors' || key === 'page_ranges' ? json(value) : value), params.id)
    if (body.ai_policy === 'blocked') agents.cancelWhere('paper_id=?', params.id)
    const item = paper(db, params.id)
    emit('paper.updated', { paper: item })
    return item
  }))
  app.delete(routes.deletePaper.path, endpoint('deletePaper', ({ params: { id } }) => {
    const existing = row(db, 'SELECT sha256 FROM papers WHERE id=?', id)
    agents.cancelWhere('paper_id=?', id)
    run(db, 'DELETE FROM papers WHERE id=?', id)
    void ingest.abort(id)
    try { removeOriginal(paths, existing.sha256) } catch { /* maintenance reconciles */ }
    return new Outcome(204)
  }))
  app.delete(routes.dropPdf.path, endpoint('dropPdf', async ({ params: { id } }) => {
    const existing = row(db, 'SELECT * FROM papers WHERE id=?', id)
    if (existing.status === 'ingesting') conflict('paper_not_ready', '분석이 끝난 뒤 원본을 삭제해 주세요.')
    run(db, "UPDATE papers SET pdf_state='dropped',pdf_bytes=0 WHERE id=?", id)
    const stopping = ingest.abort(id)
    if (stopping) await stopping
    if (!db.open) conflict('abstract_cancelled', '서재가 닫혔습니다.')
    if (!get(db, "SELECT 1 FROM papers WHERE sha256=? AND pdf_state='kept'", existing.sha256)) {
      try { removeOriginal(paths, existing.sha256) } catch { /* maintenance reconciles */ }
    }
    const item = paper(db, id)
    emit('paper.updated', { paper: item })
    return item
  }))
  app.get(routes.getPdf.path, endpoint('getPdf', ({ params: { id } }, c) => {
    const item = row(db, 'SELECT pdf_state,sha256 FROM papers WHERE id=?', id)
    if (item.pdf_state === 'dropped') conflict('pdf_dropped', '원본 PDF를 다시 첨부해 주세요.')
    return pdfResponse(paths, item.sha256, c.req.header('range'), c.req.raw.method === 'HEAD')
  }))
  app.get(routes.outline.path, endpoint('outline', ({ params: { id } }) => {
    const p = ready(paper(db, id))
    return { revision: p.revision, sections: all(db, 'SELECT *, last_seq-first_seq+1 AS post_count FROM sections WHERE paper_id=? ORDER BY ord', id) }
  }))
  app.get(routes.paperBrief.path, endpoint('paperBrief', ({ params: { id } }) => {
    const item = ready(paper(db, id))
    const conclusion = all(db, `SELECT s.seq,s.text FROM posts s JOIN sections o ON o.id=s.section_id
      WHERE s.paper_id=? AND s.seq IS NOT NULL
      AND (lower(o.title) LIKE '%conclu%' OR o.title LIKE '%결론%')
      AND s.kind IN ('heading','text','list') ORDER BY s.seq LIMIT 12`, id)
    const media = posts(db, `s.paper_id=? AND s.seq IS NOT NULL
      AND (s.kind IN ('figure','table') OR json_extract(s.meta,'$.media.type') IN ('figure','table'))
      ORDER BY s.seq LIMIT 20`, id)
    return { title: item.title, revision: item.revision, ...readAbstract(db, item, hasOriginal), conclusion, media, artifacts: artifactLinks(db, id) }
  }))
  app.post(routes.recoverAbstract.path, endpoint('recoverAbstract', async ({ params: { id }, body }) => {
    const item = ready(paper(db, id), body.revision)
    const saved = row<{ sha256: string; abstract_kind: AbstractKind | null }>(db, 'SELECT sha256,abstract_kind FROM papers WHERE id=?', id)
    if (saved.abstract_kind) return { abstract: item.abstract, abstract_kind: saved.abstract_kind }
    if (item.pdf_state !== 'kept' || !hasOriginal(saved.sha256)) conflict('pdf_dropped', '같은 원본 PDF를 다시 첨부해 주세요.')
    const result = await ingest.recoverAbstract(id, saved.sha256, item.lang ?? 'en').catch(error => {
      if (!db.open) throw error
      const current = ready(paper(db, id), body.revision)
      if (current.pdf_state !== 'kept' || !hasOriginal(saved.sha256)) conflict('pdf_dropped', '같은 원본 PDF를 다시 첨부해 주세요.')
      throw error
    })
    if (!db.open) conflict('abstract_cancelled', '서재가 닫혔습니다.')
    const updated = run(db, `UPDATE papers SET abstract=?,abstract_kind=? WHERE id=? AND sha256=?
      AND revision=? AND status='ready' AND pdf_state='kept' AND abstract_kind IS NULL`,
    result.abstract, result.abstract_kind, id, saved.sha256, item.revision)
    if (updated.changes === 0) {
      const current = ready(paper(db, id), body.revision)
      if (current.pdf_state !== 'kept') conflict('pdf_dropped', '같은 원본 PDF를 다시 첨부해 주세요.')
      const cached = row<{ abstract_kind: AbstractKind | null }>(db, 'SELECT abstract_kind FROM papers WHERE id=?', id)
      if (cached.abstract_kind) return { abstract: current.abstract, abstract_kind: cached.abstract_kind }
      conflict('stale_revision', '논문이 바뀌었습니다. 다시 시도해 주세요.')
    }
    emit('paper.updated', { paper: paper(db, id) })
    return result
  }))
  app.get(routes.reference.path, endpoint('reference', ({ params }) => {
    const ref = row(db, `SELECT r.id,r.label,r.text,s.text IS NOT NULL AS saved
      FROM refs r LEFT JOIN reading_list_refs s ON s.paper_id=r.paper_id AND s.text=r.text
      WHERE r.id=? AND r.paper_id=?`, params.ref_id, params.id)
    return { ...ref, saved: Boolean(ref.saved) }
  }))
  app.post(routes.reveal.path, endpoint('reveal', ({ params: { id }, body }) => {
    const size = body.count ?? settings(db).timeline.batch_size
    const result = db.transaction(() => {
      const p = ready(paper(db, id), body.revision)
      const batch = get<Batch>(db, 'SELECT first_seq,last_seq FROM paper_batches WHERE paper_id=? AND revision=? AND first_seq=?',
        id, p.revision, body.after_seq + 1)
      if (batch) return { batch, p, changed: false }
      if (body.after_seq !== p.revealed_seq) conflict('cursor_conflict', '현재 열림 위치에서 다시 요청해 주세요.')
      if (body.after_seq === p.post_count) return { batch: null, p, changed: false }
      const next = boundary(db, p, body.after_seq + 1, size)
      run(db, 'INSERT INTO paper_batches VALUES(?,?,?,?)', id, p.revision, next.first_seq, next.last_seq)
      run(db, 'UPDATE papers SET revealed_seq=?,last_opened_at=? WHERE id=?', next.last_seq, now(), id)
      countToday(db, 'batches')
      return { batch: next, p: paper(db, id), changed: true }
    })()
    const { p, batch } = result
    const remaining = p.post_count - p.revealed_seq
    const preview = remaining ? boundary(db, p, p.revealed_seq + 1, size) : null
    const next_preview = preview ? row(db, `SELECT
      (SELECT o.title FROM posts s JOIN sections o ON o.id=s.section_id WHERE s.paper_id=? AND s.seq=?) AS section_title,
      COALESCE(SUM(kind IN ('figure','table') OR COALESCE(json_extract(meta,'$.media.type') IN ('figure','table'),0)),0) AS figures,
      COALESCE(SUM(kind='equation' OR COALESCE(json_extract(meta,'$.media.type')='equation',0)),0) AS equations
      FROM posts WHERE paper_id=? AND seq BETWEEN ? AND ?`,
      id, preview.first_seq, id, preview.first_seq, preview.last_seq) : null
    if (result.changed) emit('paper.updated', { paper: p })
    return { revision: p.revision, posts: batch ? batchPosts(db, id, batch) : [], batch,
      revealed_seq: p.revealed_seq, remaining, next_preview, caught_up: remaining === 0 }
  }))
  app.get(routes.timeline.path, endpoint('timeline', ({ params: { id }, query }) => {
    const p = ready(paper(db, id), query.revision)
    const key = ['timeline', id, p.revision, query.until_seq]
    const cursor = cursorValue(query.cursor, key)
    if (cursor && (cursor.length !== 1 || !Number.isSafeInteger(cursor[0]))) invalid()
    let upper = cursor?.[0] ?? p.revealed_seq + 1
    if (!cursor && query.until_seq && query.until_seq <= p.revealed_seq) {
      const target = row(db, 'SELECT first_seq FROM paper_batches WHERE paper_id=? AND revision=? AND ? BETWEEN first_seq AND last_seq',
        id, p.revision, query.until_seq)
      upper = target.first_seq + 1
    }
    const batches = all<Batch>(db, 'SELECT first_seq,last_seq FROM paper_batches WHERE paper_id=? AND revision=? AND first_seq<? ORDER BY first_seq DESC LIMIT ?',
      id, p.revision, upper, query.limit + 1)
    const page = paginate(batches, query.limit, key, batch => [batch.first_seq])
    return { revision: p.revision, revealed_seq: p.revealed_seq, next_cursor: page.next_cursor,
      batches: page.items.map(batch => ({ ...batch, posts: batchPosts(db, id, batch) })),
      agent_threads: cursor ? [] : agents.timelineThreads(id) }
  }))
  app.get(routes.around.path, endpoint('around', ({ params: { id }, query }) => {
    const p = ready(paper(db, id), query.revision)
    const target = row<{ id: number; thread_pos: number; thread_len: number }>(db, 'SELECT id,thread_pos,thread_len FROM posts WHERE paper_id=? AND seq=?', id, query.seq)
    const batch = get<Batch>(db, 'SELECT first_seq,last_seq FROM paper_batches WHERE paper_id=? AND revision=? AND first_seq<=? AND last_seq>=?',
      id, p.revision, query.seq, query.seq)
    let preview
    if (query.include_unrevealed && !batch) {
      const first = Math.max(1, query.seq - target.thread_pos - 2, query.seq - 7)
      const last = Math.min(p.post_count, first + 14, query.seq + target.thread_len - target.thread_pos + 3)
      const cards = batchPosts(db, id, { first_seq: first, last_seq: last })
      preview = { first_seq: first, last_seq: last, posts: cards, section: cards.find(card => card.id === target.id)?.section ?? null }
    }
    return { revision: p.revision, revealed_seq: p.revealed_seq, target_id: target.id, preview,
      batch: batch ? { ...batch, posts: batchPosts(db, id, batch) } : null }
  }))
  app.put(routes.progress.path, endpoint('progress', ({ params: { id }, body }) => {
    const state = db.transaction(() => {
      const p = ready(paper(db, id), body.revision)
      const read_seq = Math.max(p.read_seq, Math.min(p.revealed_seq, body.read_seq))
      const position = body.position
      if (position && position.seq > read_seq) invalid('읽기 위치가 열린 범위를 벗어났습니다.')
      const changed = position && run(db, 'UPDATE papers SET resume_seq=?,resume_at=? WHERE id=? AND resume_at<?',
        position.seq, position.observed_at, id, position.observed_at).changes
      if (read_seq > p.read_seq || changed) {
        run(db, 'UPDATE papers SET read_seq=?,last_opened_at=? WHERE id=?', read_seq, now(), id)
        return { current: paper(db, id), changed: true }
      }
      return { current: p, changed: false }
    })()
    const p = state.current
    if (state.changed) emit('paper.updated', { paper: p })
    return { revision: p.revision, read_seq: p.read_seq, revealed_seq: p.revealed_seq, finished: p.finished_at !== null, today: today(db) }
  }))
  app.put(routes.completion.path, endpoint('completion', ({ params: { id }, body }) => {
    ready(paper(db, id), body.revision)
    if (body.finished) run(db, 'UPDATE papers SET finished_at=COALESCE(finished_at,?) WHERE id=?', now(), id)
    else run(db, 'UPDATE papers SET finished_at=NULL WHERE id=?', id)
    const item = paper(db, id)
    emit('paper.updated', { paper: item })
    return item
  }))
}

