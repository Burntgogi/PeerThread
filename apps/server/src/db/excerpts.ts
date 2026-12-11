import type { NoteEntry, PageRange } from '@xpaper/shared'
import { all, parse, type DB, type Row } from '../db/store.ts'
import { digest } from '../http.ts'
import { continuousPrintRange, manualPageLabel } from './pageRanges.ts'

export function noteTags(text: string) {
  const matches = text.matchAll(/(?<![\p{L}\p{M}\p{N}_/#])#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*)/gu)
  return [...new Set(Array.from(matches, match => match[1].normalize('NFC').toLowerCase()))]
}

const liveSource = ` JOIN posts r ON r.id=coalesce(s.root_id,s.id)
  LEFT JOIN reading_anchors a ON a.post_id=r.id LEFT JOIN restored_quotes old ON old.post_id=s.id`
const sourceFields = `coalesce(old.exact,a.exact,r.text) AS quote, r.seq,r.id AS source_post_id,
  coalesce(old.page,a.page,json_extract(r.source,'$.page')) AS page,
  CASE WHEN coalesce(old.page,a.page,json_extract(r.source,'$.page'))=json_extract(r.source,'$.page')
    THEN json_extract(r.source,'$.page_label') END AS page_label,
  r.thread_id,json_extract(r.meta,'$.cut_before') AS cut_before,json_extract(r.meta,'$.cut_after') AS cut_after,
  NULL AS archived_revision, old.post_id IS NOT NULL OR a.exact IS NOT NULL AND a.exact!=r.text AS quote_moved`

export const liveLikes = `SELECT s.id*2+1 AS id,
  CASE WHEN length(trim(coalesce(l.note,'')))>0 THEN 'like' ELSE 'highlight' END AS kind,
  CASE WHEN length(trim(coalesce(l.note,'')))>0 THEN l.note ELSE '' END AS text,l.liked_at AS created_at,s.paper_id,s.id AS post_id,${sourceFields},
  CASE WHEN s.seq IS NULL THEN s.text END AS reply_text,s.author_type
  FROM likes l JOIN posts s ON s.id=l.post_id${liveSource}`

// Stable keys also distinguish a liked reply and its own like note when timestamps coincide.
export const notesSql = `SELECT s.id*2 AS id,'reply' AS kind,s.text,s.created_at,s.paper_id,s.id AS post_id,
  ${sourceFields},NULL AS reply_text,s.author_type FROM posts s${liveSource}
  WHERE s.author_type='user' AND s.kind='note'
  UNION ALL ${liveLikes}
  UNION ALL SELECT -2*id,'reply',post_text,created_at,paper_id,NULL,exact,NULL,NULL,page,NULL,NULL,0,0,revision,1,NULL,author_type
    FROM detached_records WHERE author_type='user'
  UNION ALL SELECT -2*id-1,CASE WHEN length(trim(coalesce(like_note,'')))>0 THEN 'like' ELSE 'highlight' END,
    CASE WHEN length(trim(coalesce(like_note,'')))>0 THEN like_note ELSE '' END,liked_at,paper_id,NULL,exact,NULL,NULL,page,NULL,NULL,0,0,revision,1,
    CASE WHEN author_type!='paper' THEN post_text END,author_type FROM detached_records WHERE liked_at IS NOT NULL`

export const excerptSelect = (query: string) => `SELECT n.*,n.created_at AS sort_value,p.title,p.authors,p.year,p.venue,p.doi,
  p.arxiv_id,p.citekey,p.sha256,p.revision,p.status,p.pdf_state,p.page_count,p.page_ranges,
  c.quote AS checked_quote,c.end_page,c.checked_at,
  CASE WHEN c.end_page BETWEEN n.page+1 AND p.page_count THEN
    (SELECT json_group_array(DISTINCT json_array(json_extract(s.source,'$.page'),json_extract(s.source,'$.page_label')))
      FROM posts s WHERE s.paper_id=n.paper_id
      AND json_extract(s.source,'$.page') BETWEEN n.page AND c.end_page
      AND json_extract(s.source,'$.page_label') IS NOT NULL)
  END AS range_labels
  FROM (${query}) n JOIN papers p ON p.id=n.paper_id
  LEFT JOIN citation_reviews c ON c.paper_id=n.paper_id AND c.page=n.page AND c.source_text=n.quote`

export const citationToken = (r: Row) => digest([r.sha256, r.page, r.quote])

export function excerpts(db: DB, rows: Row[], includeContext?: boolean): NoteEntry[] {
  const groups = new Map<string, NonNullable<NoteEntry['paragraph']>>()
  const key = (r: Row) => r.paper_id + '/' + r.thread_id
  if (includeContext && rows.length) {
    const wanted = rows.filter(r => r.thread_id != null).map(r => [r.paper_id, r.thread_id])
    const pieces = all(db, `SELECT paper_id,thread_id,seq,text,src_start,src_end FROM posts
      WHERE (paper_id,thread_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))
      ORDER BY paper_id,thread_id,seq`, JSON.stringify(wanted))
    let previousEnd: number | undefined
    for (const p of pieces) {
      const group = groups.get(key(p))
      if (group) {
        group.text += (previousEnd === p.src_start ? '' : ' ') + p.text
        group.last_seq = p.seq
        group.post_count++
      } else groups.set(key(p), { first_seq: p.seq, last_seq: p.seq, post_count: 1, text: p.text })
      previousEnd = p.src_end
    }
  }
  return rows.map(r => {
    const ranges = parse<PageRange[]>(r.page_ranges, [])
    const manualLabel = r.page ? manualPageLabel(ranges, r.page) : null
    const pageLabel = manualLabel ?? r.page_label
    const canReview = r.status === 'ready' && r.page && r.page <= r.page_count && r.pdf_state === 'kept'
    let citationReview: NoteEntry['citation_review']
    if (r.checked_at && r.end_page >= r.page && r.end_page <= r.page_count) {
      const automatic = new Map<number, string | null>()
      for (const [page, label] of parse<[number, string][]>(r.range_labels, [])) {
        automatic.set(page, automatic.has(page) && automatic.get(page) !== label ? null : label)
      }
      const labels = Array.from({ length: r.end_page - r.page + 1 }, (_, index) => {
        const page = r.page + index
        if (!index) return pageLabel
        return manualPageLabel(ranges, page) ?? automatic.get(page) ?? null
      })
      citationReview = { quote: r.checked_quote, end_page: r.end_page, checked_at: r.checked_at,
        end_label: labels.at(-1) ?? null, printed_range: continuousPrintRange(labels) }
    }
    return {
      key: String(r.id), kind: r.kind, text: r.text, tags: noteTags(r.text), created_at: r.created_at,
      quote: r.quote, seq: r.seq, page: r.page, page_label: pageLabel, page_label_manual: Boolean(manualLabel),
      post_id: r.post_id, source_post_id: r.source_post_id,
      ...(canReview ? { review_token: citationToken(r), pdf_page_count: r.page_count } : {}),
      ...(citationReview ? { citation_review: citationReview } : {}),
      provenance: { pdf_sha256: r.sha256, revision: r.archived_revision ?? (r.quote_moved ? null : r.revision),
        pdf_available: r.pdf_state === 'kept', location: !r.quote_moved && r.seq && r.page ? 'linked' : 'unconfirmed' },
      paragraph: groups.get(key(r)), cut_before: !r.quote_moved && !!r.cut_before, cut_after: !r.quote_moved && !!r.cut_after,
      ...(r.reply_text != null ? { liked_reply: { text: r.reply_text, author_type: r.author_type } } : {}),
      paper: { id: r.paper_id, title: r.title, authors: parse(r.authors, []), year: r.year, venue: r.venue, doi: r.doi, arxiv_id: r.arxiv_id,
        citekey: r.citekey },
    }
  })
}
