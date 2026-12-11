import type { Hono } from 'hono'
import { routes } from '@xpaper/shared'
import { excerptSelect, excerpts, liveLikes } from '../db/excerpts.ts'
import { all, collection, countToday, get, insert, paperSummary, post, posts, row, run, type DB } from '../db/store.ts'
import { conflict, endpoint, invalid, now, Outcome, type Emit } from '../http.ts'
import type { Agents } from '../agents/queue.ts'
import { descendants, orderedPage } from './library.ts'

function visible(db: DB, id: number) {
  const r = row(db, `SELECT s.id,s.seq,s.root_id,s.paper_id,p.revealed_seq,p.revision,p.status
    FROM posts s JOIN papers p ON p.id=s.paper_id WHERE s.id=?`, id)
  if (r.status !== 'ready') conflict('paper_not_ready', '분석이 완료된 뒤 원문을 열 수 있습니다.')
  return r
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/gu, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!)

export function reader(app: Hono, db: DB, agents: Agents, emit: Emit) {
  app.get(routes.getPost.path, endpoint('getPost', ({ params: { id } }) => {
    visible(db, id)
    return post(db, id)
  }))
  app.get(routes.thread.path, endpoint('thread', ({ params: { id } }) => {
    const item = visible(db, id)
    const agentThread = get<{ id: number }>(db, `WITH RECURSIVE ancestors(id,parent_id) AS (
      SELECT id,parent_id FROM posts WHERE id=? UNION ALL
      SELECT p.id,p.parent_id FROM posts p JOIN ancestors a ON p.id=a.parent_id
    ) SELECT t.id FROM agent_threads t JOIN ancestors a ON a.id=t.id`, id)
    if (agentThread) {
      const root = post(db, agentThread.id)
      const children = `WITH RECURSIVE tree(id) AS (
        SELECT id FROM posts WHERE parent_id=? UNION ALL SELECT s.id FROM posts s JOIN tree t ON s.parent_id=t.id
      ) SELECT id FROM tree`
      return { root, siblings: posts(db, "s.kind='agent_thread' AND (s.id=? OR s.parent_id=?) ORDER BY s.id", root.id, root.id),
        replies: posts(db, "s.kind!='agent_thread' AND s.id IN (" + children + ') ORDER BY s.created_at,s.id', root.id),
      }
    }
    const rootId = item.root_id ?? id
    const root = post(db, rootId)
    if (root.author_type !== 'paper') throw new Error('Invalid root')
    return { root, siblings: posts(db, 's.paper_id=? AND s.thread_id=? ORDER BY s.seq', item.paper_id, root.thread.id),
      replies: posts(db, `s.root_id=? AND s.id NOT IN (WITH RECURSIVE tree(id) AS (
        SELECT t.id FROM agent_threads t JOIN posts h ON t.id=h.id WHERE h.root_id=? UNION ALL
        SELECT s.id FROM posts s JOIN tree t ON s.parent_id=t.id
      ) SELECT id FROM tree) ORDER BY s.created_at,s.id`, rootId, rootId) }
  }))
  app.post(routes.reply.path, endpoint('reply', ({ params, body }) => new Outcome(201, agents.reply(params.id, body.text, body.request_id))))
  app.post(routes.createAgentThread.path, endpoint('createAgentThread', ({ params, body }) => new Outcome(202, agents.createThread(params.id, body))))
  app.delete(routes.deletePost.path, endpoint('deletePost', ({ params: { id } }) => {
    const target = visible(db, id)
    if (!target.root_id) invalid('원문 게시물은 논문과 함께 삭제할 수 있습니다.')
    const children = all<{ id: number }>(db, `WITH RECURSIVE tree(id) AS (
      SELECT ? UNION ALL SELECT s.id FROM posts s JOIN tree t ON s.parent_id=t.id
    ) SELECT id FROM tree`, id)
    for (const child of children) agents.cancelWhere('trigger_post_id=? OR reply_post_id=?', child.id, child.id)
    run(db, 'DELETE FROM posts WHERE id=?', id)
    for (const child of children) emit('post.deleted', { post_id: child.id, root_id: target.root_id, paper_id: target.paper_id, revision: target.revision })
    return new Outcome(204)
  }))
  app.put(routes.like.path, endpoint('like', ({ params: { id }, body }) => {
    visible(db, id)
    if (post(db, id).status !== 'done') conflict('post_not_ready', '답글이 완료된 뒤에 좋아요를 누를 수 있습니다.')
    const note = body?.note?.trim() || null
    db.transaction(() => {
      if (run(db, 'INSERT OR IGNORE INTO likes(post_id,note,liked_at) VALUES(?,?,?)', id, note, now()).changes) countToday(db, 'likes')
      else if (body && Object.hasOwn(body, 'note')) run(db, 'UPDATE likes SET note=? WHERE post_id=?', note, id)
    })()
    const value = post(db, id)
    emit('post.updated', { post: value })
    return value
  }))
  app.delete(routes.unlike.path, endpoint('unlike', ({ params: { id } }) => {
    visible(db, id)
    db.transaction(() => {
      run(db, 'DELETE FROM likes WHERE post_id=?', id)
      run(db, "DELETE FROM restored_quotes WHERE post_id=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author_type='paper')", id, id)
    })()
    const value = post(db, id)
    emit('post.updated', { post: value })
    return value
  }))
  app.get(routes.likes.path, endpoint('likes', ({ query }) => {
    const { q, paper_id, collection_id, sort, limit } = query
    const conditions: string[] = []
    const args: unknown[] = []
    if (paper_id) { conditions.push('s.paper_id=?'); args.push(paper_id) }
    if (collection_id) {
      collection(db, collection_id)
      const tree = descendants(collection_id)
      conditions.push('(s.paper_id IN (SELECT paper_id FROM collection_papers WHERE collection_id IN (' + tree.sql +
        ')) OR s.id IN (SELECT post_id FROM collection_posts WHERE collection_id IN (' + tree.sql + ')))')
      args.push(...tree.args, ...tree.args)
    }
    if (q) { conditions.push("instr(lower(s.text || ' ' || COALESCE(l.note,'')),lower(?))>0"); args.push(q) }
    const order = sort === 'recent' ? 'l.liked_at' : "printf('%016d:%016d',s.paper_id,coalesce(s.seq,9223372036854775807))"
    const page = orderedPage(db, 'SELECT s.id,s.paper_id,l.liked_at,' + order +
      ' AS sort_value FROM likes l JOIN posts s ON s.id=l.post_id WHERE ' + (conditions.join(' AND ') || '1'),
    args, query, ['likes', q, paper_id, collection_id, sort, limit], sort === 'paper')
    const ids = JSON.stringify(page.items.map(r => r.id))
    const excerptRows = all(db, excerptSelect(liveLikes) + ' WHERE n.post_id IN (SELECT value FROM json_each(?))', ids)
    const byPost = new Map(excerpts(db, excerptRows, query.include_context).map(entry => [entry.post_id, entry]))
    const cards = new Map(posts(db, 's.id IN (SELECT value FROM json_each(?))', ids).map(item => [item.id, item]))
    return { ...page, items: page.items.map(r => {
      const excerpt = byPost.get(r.id)!
      return { post: cards.get(r.id)!, paper: excerpt.paper, liked_at: r.liked_at, excerpt }
    }) }
  }))

  app.get(routes.collections.path, endpoint('collections', () => ({
    items: all<{ id: number }>(db, 'SELECT id FROM collections ORDER BY sort,id').map(r => collection(db, r.id)),
  })))
  app.post(routes.createCollection.path, endpoint('createCollection', ({ body }) => {
    if (body.parent_id) collection(db, body.parent_id)
    const id = insert(db, 'INSERT INTO collections(parent_id,kind,name,color,icon,sort,created_at) VALUES(?,?,?,?,?,?,?)',
      body.parent_id ?? null, body.kind ?? 'folder', body.name, body.color ?? null, body.icon ?? null, body.sort ?? 0, now())
    return new Outcome(201, collection(db, id))
  }))
  app.patch(routes.patchCollection.path, endpoint('patchCollection', ({ params: { id }, body }) => {
    collection(db, id)
    if (body.parent_id) {
      collection(db, body.parent_id)
      const tree = descendants(id)
      if (get(db, 'SELECT 1 WHERE ? IN (' + tree.sql + ')', body.parent_id, ...tree.args)) invalid('컬렉션을 자기 하위로 옮길 수 없습니다.')
    }
    const entries = Object.entries(body)
    if (entries.length) run(db, 'UPDATE collections SET ' + entries.map(([field]) => field + '=?').join(',') + ' WHERE id=?',
      ...entries.map(([, value]) => value), id)
    return collection(db, id)
  }))
  app.delete(routes.deleteCollection.path, endpoint('deleteCollection', ({ params: { id } }) => {
    collection(db, id)
    run(db, 'DELETE FROM collections WHERE id=?', id)
    return new Outcome(204)
  }))
  app.put(routes.addMember.path, endpoint('addMember', ({ params: { id }, body }) => {
    collection(db, id)
    if (body.item_type === 'post') {
      visible(db, body.item_id)
      run(db, 'INSERT OR IGNORE INTO collection_posts VALUES(?,?,?)', id, body.item_id, now())
    } else {
      row(db, 'SELECT id FROM papers WHERE id=?', body.item_id)
      run(db, 'INSERT OR IGNORE INTO collection_papers VALUES(?,?,?)', id, body.item_id, now())
    }
    return new Outcome(204)
  }))
  app.delete(routes.removeMember.path, endpoint('removeMember', ({ params }) => {
    collection(db, params.id)
    const membership = params.item_type === 'post' ? 'collection_posts WHERE collection_id=? AND post_id=?'
      : 'collection_papers WHERE collection_id=? AND paper_id=?'
    run(db, 'DELETE FROM ' + membership, params.id, params.item_id)
    return new Outcome(204)
  }))
  app.get(routes.collectionPosts.path, endpoint('collectionPosts', ({ params: { id }, query }) => {
    collection(db, id)
    const page = orderedPage(db, `SELECT s.id,s.paper_id,c.added_at,c.added_at AS sort_value
      FROM collection_posts c JOIN posts s ON s.id=c.post_id WHERE c.collection_id=?`,
    [id], query, ['collectionPosts', id, query.limit])
    return { ...page, items: page.items.map(r => ({ post: post(db, r.id), paper: paperSummary(db, r.paper_id), added_at: r.added_at })) }
  }))

  app.get(routes.search.path, endpoint('search', ({ query }) => {
    const words = query.q.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu)
    if (!words?.length) return { items: [], next_cursor: null }
    const terms = words.map(word => '"' + word + '"' + (/[가-힣]{2}/u.test(word) ? '*' : ''))
    if (query.unit === 'paragraph') {
      const unique = [...new Set(terms)]
      if (unique.length > 8) invalid('문단 검색은 서로 다른 단어를 최대 8개까지 지원합니다.')
      const candidateFilter = ["s.thread_len>1 AND s.seq IS NOT NULL AND p.status='ready'"]
      if (query.paper_id) candidateFilter.push('s.paper_id=?')
      if (!query.include_unrevealed) candidateFilter.push('s.seq<=p.revealed_seq')
      const liked = query.scope === 'liked' ? `AND EXISTS (SELECT 1 FROM posts h JOIN likes l ON l.post_id=h.id
        WHERE h.paper_id=s.paper_id AND h.thread_id=s.thread_id AND h.seq IS NOT NULL
        ${query.include_unrevealed ? '' : 'AND h.seq<=p.revealed_seq'})` : ''
      const page = orderedPage(db, `WITH hits AS (
        ${unique.map((_, i) => `SELECT rowid,${i} AS term FROM posts_fts WHERE posts_fts MATCH ?`).join(' UNION ALL ')}
      ), matched AS (
        SELECT s.paper_id,s.thread_id,MIN(s.seq) AS seq
        FROM hits JOIN posts s ON s.id=hits.rowid JOIN papers p ON p.id=s.paper_id
        WHERE ${candidateFilter.join(' AND ')} ${liked}
        GROUP BY s.paper_id,s.thread_id HAVING COUNT(DISTINCT hits.term)=?
      )
      SELECT s.id,s.paper_id,s.seq>p.revealed_seq AS unrevealed,s.seq AS sort_value,s.text AS excerpt
      FROM matched m JOIN posts s ON s.paper_id=m.paper_id AND s.seq=m.seq JOIN papers p ON p.id=s.paper_id`,
      [...unique, ...(query.paper_id ? [query.paper_id] : []), unique.length], query,
      ['paragraphSearch', unique, query.scope, query.paper_id, query.include_unrevealed, query.limit], true)
      return { ...page, items: page.items.map(r => ({ post: post(db, r.id), paper: paperSummary(db, r.paper_id),
        unrevealed: Boolean(r.unrevealed), snippet: escapeHtml(r.excerpt) })) }
    }
    const exact = words.map(word => '"' + word + '"').join(' AND ')
    const fts = terms.join(' AND ')
    const filters = ["posts_fts MATCH ? AND p.status='ready'"]
    if (!query.include_unrevealed) filters.push('(s.seq IS NULL OR s.seq <= p.revealed_seq)')
    const rank = exact === fts ? 'bm25(posts_fts)' : `
      CASE WHEN s.id IN (SELECT rowid FROM posts_fts WHERE posts_fts MATCH ?) THEN 0 ELSE 1 END
      + bm25(posts_fts) / (1 + abs(bm25(posts_fts)))`
    const args: unknown[] = exact === fts ? [fts] : [exact, fts]
    if (query.paper_id) { filters.push('s.paper_id=?'); args.push(query.paper_id) }
    if (query.scope === 'liked') filters.push('EXISTS (SELECT 1 FROM likes l WHERE l.post_id=s.id)')
    const page = orderedPage(db, `SELECT s.id,s.paper_id,s.seq>p.revealed_seq AS unrevealed,${rank} AS sort_value,
      snippet(posts_fts,0,char(1),char(2),' … ',20) AS excerpt
      FROM posts_fts JOIN posts s ON s.id=posts_fts.rowid JOIN papers p ON p.id=s.paper_id WHERE ` + filters.join(' AND '),
    args, query, ['search', fts, query.scope, query.paper_id, query.include_unrevealed, query.limit], true)
    return { ...page, items: page.items.map(r => ({ post: post(db, r.id), paper: paperSummary(db, r.paper_id),
      unrevealed: Boolean(r.unrevealed), snippet: escapeHtml(r.excerpt).replace(/\x01/gu, '<mark>').replace(/\x02/gu, '</mark>') })) }
  }))
}
