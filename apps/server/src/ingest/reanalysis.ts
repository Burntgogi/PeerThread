import { replyReferences } from '../agents/evidence.ts'
import type { shred } from '@xpaper/shredder'
import { all, get, json, row, run, type DB } from '../db/store.ts'
import { QuoteIndex, type QuoteAnchor } from './anchors.ts'

type Result = ReturnType<typeof shred>
interface PreviousPost {
  id: number; seq: number; text: string; page: number | null; saved: number
}
interface Revision {
  ids: Map<number, number>
  seqs: Map<number, number>
  read: number
  resume: number
  revealed: number
  batchEnds: number[]
  number: number
}

function archive(db: DB, paperId: number, revision: number, anchor: QuoteAnchor, where: string, ...params: number[]) {
  run(db, `INSERT OR IGNORE INTO detached_records
    (paper_id,revision,original_post_id,exact,prefix,suffix,page,post_text,author_type,liked_at,like_note,created_at)
    SELECT ?,?,s.id,coalesce(restored.exact,?),?,?,coalesce(restored.page,?),s.text,s.author_type,l.liked_at,l.note,s.created_at
    FROM posts s LEFT JOIN likes l ON l.post_id=s.id LEFT JOIN restored_quotes restored ON restored.post_id=s.id WHERE (` + where + `) AND
    (s.author_type!='paper' OR l.post_id IS NOT NULL OR EXISTS (SELECT 1 FROM collection_posts c WHERE c.post_id=s.id))`,
  paperId, revision, anchor.exact, anchor.prefix, anchor.suffix, anchor.page, ...params)
  run(db, `INSERT OR IGNORE INTO detached_collection_posts(record_id,collection_id,added_at)
    SELECT d.id,c.collection_id,c.added_at
    FROM posts s JOIN collection_posts c ON c.post_id=s.id
    JOIN detached_records d ON d.paper_id=s.paper_id AND d.original_post_id=s.id
    WHERE (` + where + ')', ...params)
}

// This and finishRevision run inside the same transaction as publishing the new posts.
// Reusing matched primary keys preserves reply trees, likes, collection links and old URLs.
export function prepareRevision(db: DB, paperId: number, result: Result): Revision | undefined {
  const p = row(db, 'SELECT revision,post_count,read_seq,resume_seq,revealed_seq FROM papers WHERE id=?', paperId)
  if (!p.post_count) return
  const previous = all<PreviousPost>(db, `SELECT s.id,s.seq,s.text,json_extract(s.source,'$.page') AS page,
    (EXISTS(SELECT 1 FROM likes WHERE post_id=s.id) OR EXISTS(SELECT 1 FROM posts c WHERE c.root_id=s.id)
      OR EXISTS(SELECT 1 FROM collection_posts WHERE post_id=s.id)) AS saved
    FROM posts s WHERE s.paper_id=? AND s.seq IS NOT NULL ORDER BY s.seq`, paperId)
  const oldIndex = new QuoteIndex(previous)
  const next = new QuoteIndex(result.posts.map(p => ({ seq: p.seq, text: p.text, page: p.source.page })))
  const ids = new Map<number, number>()
  const seqs = new Map<number, number>()
  const ends = new Map<number, number>()
  const anchors = new Map<number, QuoteAnchor>()
  let savedRevealed = 0
  // If two previous posts merge, prefer the annotated post's identity. When both are
  // annotated, the second record goes into the archive with its own quote and note.
  for (const post of [...previous].sort((a, b) => b.saved - a.saved)) {
    const current = oldIndex.anchor(post)
    const range = next.locate(current)
    if (range) {
      seqs.set(post.seq, range.first)
      ends.set(post.seq, range.last)
    }
    const anchor = (post.saved && get<QuoteAnchor>(db,
      'SELECT exact,prefix,suffix,page FROM reading_anchors WHERE post_id=?', post.id)) || current
    const seq = (anchor === current ? range : next.locate(anchor))?.first
    if (seq === undefined || ids.has(seq)) {
      if (post.saved) archive(db, paperId, p.revision, anchor, 's.id=? OR s.root_id=?', post.id, post.id)
      continue
    }
    ids.set(seq, post.id)
    if (post.saved) {
      anchors.set(post.id, anchor)
      run(db, 'INSERT OR IGNORE INTO reading_anchors VALUES(?,?,?,?,?)', post.id, anchor.exact, anchor.prefix, anchor.suffix, anchor.page)
      if (post.seq <= p.revealed_seq) savedRevealed = Math.max(savedRevealed, seq)
    }
  }

  // A thread may quote several posts. Archive the entire discussion if any quoted
  // passage disappeared rather than pointing its links at unrelated new passages.
  const threads = all(db, 'SELECT t.id,s.root_id FROM agent_threads t JOIN posts s ON s.id=t.id WHERE t.paper_id=?', paperId)
  for (const thread of threads) {
    const anchor = anchors.get(thread.root_id)
    if (!anchor) continue // its whole source tree is already archived
    const cards = all(db, "SELECT id,meta FROM posts WHERE (id=? OR parent_id=?) AND kind='agent_thread'", thread.id, thread.id)
    const lostQuote = cards.some(card => (JSON.parse(card.meta).quotes ?? []).some((seq: number) => !seqs.has(seq)))
    if (lostQuote) {
      archive(db, paperId, p.revision, anchor, `s.id IN (WITH RECURSIVE branch(id) AS (
        SELECT ? UNION ALL SELECT p.id FROM posts p JOIN branch b ON p.parent_id=b.id
      ) SELECT id FROM branch)`, thread.id)
      run(db, 'DELETE FROM posts WHERE id=?', thread.id)
    } else {
      for (const card of cards) {
        const meta = JSON.parse(card.meta)
        if (!meta.quotes) continue
        const nextQuotes = meta.quotes.map((seq: number) => seqs.get(seq)!)
        if (nextQuotes.some((seq: number, i: number) => seq !== meta.quotes[i])) meta.evidence_status = 'stale'
        meta.quotes = nextQuotes
        run(db, 'UPDATE posts SET meta=? WHERE id=?', json(meta), card.id)
        if (card.id === thread.id) run(db, 'UPDATE agent_threads SET anchor_seq=? WHERE id=?', nextQuotes[0], thread.id)
      }
    }
  }

  const boundary = (seq: number) => {
    if (!seq) return 0
    if (seq === p.post_count) return result.posts.length
    return ends.get(seq) ?? Math.max(1, Math.round(seq * result.posts.length / p.post_count))
  }
  const read = boundary(p.read_seq)
  const revealed = Math.max(read, savedRevealed, boundary(p.revealed_seq))
  const batchEnds = all(db, 'SELECT last_seq FROM paper_batches WHERE paper_id=? AND revision=? ORDER BY first_seq',
    paperId, p.revision).map(b => boundary(b.last_seq))
  // Reserve disjoint sequence/section ranges so old/new IDs can coexist during the swap.
  run(db, 'UPDATE posts SET seq=seq+? WHERE paper_id=? AND seq IS NOT NULL', Math.max(p.post_count, result.posts.length), paperId)
  run(db, 'UPDATE sections SET ord=-ord-1 WHERE paper_id=?', paperId)
  run(db, 'DELETE FROM refs WHERE paper_id=?', paperId)
  run(db, 'DELETE FROM paper_batches WHERE paper_id=?', paperId)
  return { ids, seqs, read, resume: Math.min(revealed, seqs.get(p.resume_seq) ?? boundary(p.resume_seq)), revealed, batchEnds, number: p.revision + 1 }
}

export function finishRevision(db: DB, paperId: number, revision: Revision, result: Result) {
  // Preserve section-scoped agent threads before deleting the old section and its cascading foreign keys.
  run(db, `UPDATE agent_threads SET section_id=(SELECT root.section_id FROM posts s JOIN posts root ON root.id=s.root_id WHERE s.id=agent_threads.id)
    WHERE paper_id=? AND section_id IS NOT NULL`, paperId)
  run(db, 'DELETE FROM sections WHERE paper_id=? AND ord<0', paperId)
  const agentPosts = all(db, "SELECT id,text,meta FROM posts WHERE paper_id=? AND author_type='agent' AND status='done'", paperId)
  for (const post of agentPosts) {
    const meta = JSON.parse(post.meta)
    const citations = [...replyReferences(post.text)].map(ref => ref.seq)
    const evidence = (meta.evidence ?? []) as { seq: number; page: number | null }[]
    if (citations.some(seq => revision.seqs.get(seq) !== seq)
      || evidence.some(e => revision.seqs.get(e.seq) !== e.seq || result.posts[e.seq - 1]?.source.page !== e.page)) {
      run(db, 'UPDATE posts SET meta=? WHERE id=?', json({ ...meta, evidence_status: 'stale', evidence: [] }), post.id)
    }
  }
  // Recreate a continuous revealed timeline, keeping previous batch ends when possible.
  let start = 1
  for (const end of [...revision.batchEnds, revision.revealed]) {
    const limit = Math.min(end, revision.revealed)
    while (start <= limit) {
      const last = Math.min(start + 99, limit)
      run(db, 'INSERT INTO paper_batches VALUES(?,?,?,?)', paperId, revision.number, start, last)
      start = last + 1
    }
  }
}
