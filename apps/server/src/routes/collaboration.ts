import type { Hono } from 'hono'
import { routes } from '@xpaper/shared'
import { all, get, insert, post, type DB } from '../db/store.ts'
import { conflict, digest, endpoint, now, type Emit } from '../http.ts'

export function collaboration(app: Hono, db: DB, emit: Emit) {
  app.post(routes.importExcerpts.path, endpoint('importExcerpts', ({ body }) => {
    const result = db.transaction(() => {
      const resolved = body.bundle.items.map((item, index) => {
        const paper = get<{ id: number; revision: number }>(db, "SELECT id,revision FROM papers WHERE sha256=? AND status='ready'", item.pdf_sha256)
        const roots = paper && item.page ? all<{ id: number; seq: number }>(db,
          "SELECT id,seq FROM posts WHERE paper_id=? AND seq IS NOT NULL AND json_extract(source,'$.page')=? AND text=? LIMIT 2",
          paper.id, item.page, item.quote) : []
        const root = roots.length === 1 ? roots[0] : undefined
        const note = item.note.trim() ? item.note : '공유 발췌 · ' + item.quote
        const duplicate = root && get(db, "SELECT 1 FROM posts WHERE root_id=? AND author_type='user' AND kind='note' AND text=?", root.id, note)
        return {
          index, paper, root, note,
          status: root ? duplicate ? 'already_present' : 'matched' : roots.length ? 'ambiguous' : 'unmatched',
        } as const
      })
      const token = digest([body.bundle, resolved.map(item => [item.paper?.id, item.paper?.revision, item.root?.id])])
      const ids: number[] = []
      if (body.confirm !== undefined) {
        if (body.confirm !== token) conflict('bundle_changed', '서재가 바뀌었습니다. 연결 후보를 다시 확인해 주세요.')
        for (const item of resolved) {
          if (!item.paper || !item.root || item.status !== 'matched') continue
          const { paper, root, note } = item
          if (get(db, "SELECT 1 FROM posts WHERE root_id=? AND author_type='user' AND kind='note' AND text=?", root.id, note)) continue
          ids.push(insert(db, `INSERT INTO posts(paper_id,parent_id,root_id,author_type,kind,status,text,created_at)
            VALUES(?,?,?,'user','note','done',?,?)`, paper.id, root.id, root.id, note, now()))
        }
      }
      const matches = resolved.map(item => ({ index: item.index, paper_id: item.paper?.id ?? null, seq: item.root?.seq ?? null, status: item.status }))
      return { token, applied: ids.length, ids, matches }
    })()
    for (const id of result.ids) emit('post.created', { post: post(db, id) })
    return { token: result.token, applied: result.applied, matches: result.matches }
  }))
}
