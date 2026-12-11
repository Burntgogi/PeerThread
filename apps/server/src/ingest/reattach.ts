import { all, get, insert, json, row, run, type DB, type Row } from '../db/store.ts'
import { conflict } from '../http.ts'
import { QuoteIndex } from './anchors.ts'

function pairs(text: string) {
  const chars = [...text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '').slice(0, 6000)]
  return new Set(chars.length < 2 ? chars : chars.slice(1).map((b, i) => chars[i] + b))
}

export function withCandidates(db: DB, paperId: number, records: Row[]) {
  const pages = new Set<number>()
  for (const record of records) if (record.page) {
    for (const n of [record.page - 1, record.page, record.page + 1]) pages.add(n)
  }
  const passages = all<{ post_id: number; seq: number; page: number; text: string; liked: number }>(db, `SELECT s.id AS post_id,s.seq,s.text,json_extract(s.source,'$.page') AS page,l.post_id IS NOT NULL AS liked
    FROM posts s LEFT JOIN likes l ON l.post_id=s.id WHERE s.paper_id=? AND s.seq IS NOT NULL
    AND json_extract(s.source,'$.page') IN (SELECT value FROM json_each(?))`, paperId, json([...pages]))
    .map(p => ({ ...p, grams: pairs(p.text) }))
  return records.map(r => {
    const grams = pairs(r.exact)
    const ranked = passages.filter(p => r.page && Math.abs(p.page - r.page) <= 1).map(p => {
      let matches = 0
      for (const pair of grams) if (p.grams.has(pair)) matches++
      const score = 2 * matches / (grams.size + p.grams.size || 1)
      return { post_id: p.post_id, seq: p.seq, page: p.page, text: p.text, liked: Boolean(p.liked), score }
    }).filter(p => p.score >= 0.12).sort((a, b) => b.score - a.score ||
      Math.abs(a.page - r.page) - Math.abs(b.page - r.page) || a.seq - b.seq)
    return { ...r, candidates: ranked.slice(0, 3) }
  })
}

export function reattach(db: DB, paperId: number, recordId: number, targetId: number, revision: number, mergeLike = false) {
  return db.transaction(() => {
    const state = row(db, 'SELECT revision,status FROM papers WHERE id=?', paperId)
    if (state.revision !== revision || state.status !== 'ready') conflict('stale_revision', '논문이 바뀌었습니다. 후보를 다시 확인해 주세요.')
    const saved = row(db, 'SELECT * FROM detached_records WHERE paper_id=? AND id=?', paperId, recordId)
    const target = row<{text: string; seq: number; page: number | null}>(db, `SELECT text,seq,json_extract(source,'$.page') AS page FROM posts
      WHERE id=? AND paper_id=? AND seq IS NOT NULL`, targetId, paperId)
    const hasLike = saved.author_type === 'paper' && !!saved.liked_at && !!get(db, 'SELECT 1 FROM likes WHERE post_id=?', targetId)
    if (hasLike && !mergeLike) conflict('like_exists', '이미 좋아요한 위치입니다. 기존 기록을 유지하고 별도 메모로 연결할 수 있습니다.')
    let createdId: number | undefined
    // A colliding bookmark and an archived collection excerpt each keep their own quote.
    if (saved.author_type !== 'paper' || hasLike || !saved.liked_at) {
      const isAgent = saved.author_type === 'agent'
      const body = saved.author_type === 'paper' ? saved.like_note || saved.exact : saved.post_text
      createdId = insert(db, `INSERT INTO posts(paper_id,parent_id,root_id,author_type,kind,status,text,meta,created_at)
        VALUES(?,?,?,?,?,'done',?,?,?)`, paperId, targetId, targetId, isAgent ? 'agent' : 'user',
      isAgent ? 'reply' : 'note', body, json(isAgent ? { evidence_status: 'stale' } : {}), saved.created_at)
    }
    const attachedId = createdId ?? targetId
    if (saved.liked_at) {
      run(db, 'INSERT INTO likes(post_id,note,liked_at) VALUES(?,?,?)', attachedId,
        hasLike ? null : saved.like_note, saved.liked_at)
    }
    run(db, 'INSERT OR REPLACE INTO restored_quotes(post_id,exact,page) VALUES(?,?,?)', attachedId, saved.exact, saved.page)
    run(db, `INSERT OR IGNORE INTO collection_posts(collection_id,post_id,added_at)
      SELECT collection_id,?,added_at FROM detached_collection_posts WHERE record_id=?`, attachedId, recordId)
    const onPage = all<typeof target>(db, `SELECT seq,text,json_extract(source,'$.page') AS page FROM posts
      WHERE paper_id=? AND seq IS NOT NULL AND json_extract(source,'$.page') IS ? ORDER BY seq`, paperId, target.page)
    const anchor = new QuoteIndex(onPage).anchor(target)
    run(db, 'INSERT OR IGNORE INTO reading_anchors VALUES(?,?,?,?,?)', targetId, anchor.exact, anchor.prefix, anchor.suffix, target.page)
    run(db, 'DELETE FROM detached_records WHERE id=?', recordId)
    return createdId
  })()
}
