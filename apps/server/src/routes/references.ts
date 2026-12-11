import type { Hono } from 'hono'
import { routes } from '@xpaper/shared'
import { all, row, run, type DB } from '../db/store.ts'
import { endpoint, Outcome } from '../http.ts'
import { orderedPage } from './library.ts'
import { arxivPattern, bibliographicId, doiPattern } from './bibliography.ts'

const normalizedTitle = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const arxivBase = (value: string) => value.replace(/v\d+$/iu, '')

function referenceIds(text: string) {
  let doi = text.match(doiPattern)?.[0]?.replace(/[.,;:]+$/u, '')?.toLowerCase()
  if (doi?.endsWith(')') && (doi.match(/\)/gu)?.length ?? 0) > (doi.match(/\(/gu)?.length ?? 0)) doi = doi.slice(0, -1)
  const arxiv = text.match(new RegExp('(?:arxiv\\s*:\\s*|arxiv\\.org/(?:abs|pdf)/)(' + arxivPattern.source + ')', 'iu'))?.[1]?.toLowerCase()
  return { doi, arxiv: arxiv && arxivBase(arxiv) }
}

export function referenceRoutes(app: Hono, db: DB) {
  app.get(routes.readingList.path, endpoint('readingList', ({ query }) => orderedPage(db,
    `SELECT s.rowid AS id,s.rowid AS sort_value,s.paper_id,p.title,s.text
      FROM reading_list_refs s JOIN papers p ON p.id=s.paper_id`, [], query, ['reading-list', query.limit])))
  app.get(routes.references.path, endpoint('references', ({ params: { id }, query }) => {
    const paper = row(db, 'SELECT revision FROM papers WHERE id=?', id)
    // Keep saved citations visible even if reanalysis changes their text or removes them.
    const sql = `SELECT r.id,r.label,r.text,s.text IS NOT NULL AS saved,r.id AS sort_value
      FROM refs r LEFT JOIN reading_list_refs s ON s.paper_id=r.paper_id AND s.text=r.text
      WHERE r.paper_id=? ${query.saved ? 'AND s.text IS NOT NULL' : ''}
      UNION ALL SELECT -s.rowid,NULL,s.text,1,0 FROM reading_list_refs s
      WHERE s.paper_id=? AND NOT EXISTS(SELECT 1 FROM refs r WHERE r.paper_id=s.paper_id AND r.text=s.text)`
    const results = orderedPage(db, sql, [id, id], query, ['references', id, paper.revision, query.saved, query.limit], true)
    const available = results.items.length ? all<{ id: number; title: string; doi: string | null; arxiv_id: string | null }>(db,
      "SELECT id,title,doi,arxiv_id FROM papers WHERE id!=? AND status='ready' ORDER BY id", id)
      .map(item => ({ id: item.id, title: item.title, titleKey: normalizedTitle(item.title),
        doi: item.doi ? bibliographicId(item.doi)?.id : undefined,
        arxiv: item.arxiv_id ? arxivBase(bibliographicId(item.arxiv_id)?.id ?? '') : undefined })) : []
    const citedBy = new Map<number, number[]>()
    const ids = results.items.filter(r => r.id > 0).map(r => r.id)
    if (ids.length) {
      for (const citation of all<{ ref_id: number; seq: number }>(db, `SELECT ref_id,seq FROM (
        SELECT json_extract(c.value,'$.ref_id') AS ref_id,s.seq,
          row_number() OVER (PARTITION BY json_extract(c.value,'$.ref_id') ORDER BY s.seq) AS nth
        FROM posts s, json_each(s.meta,'$.citations') c WHERE s.paper_id=? AND s.seq IS NOT NULL
        AND json_extract(c.value,'$.ref_id') IN (SELECT value FROM json_each(?))
      ) WHERE nth<=15 ORDER BY seq`, id, JSON.stringify(ids))) {
        const seqs = citedBy.get(citation.ref_id) ?? []
        if (!seqs.includes(citation.seq)) seqs.push(citation.seq)
        citedBy.set(citation.ref_id, seqs)
      }
    }
    return { ...results, items: results.items.map(r => {
      const { doi, arxiv } = referenceIds(r.text)
      const referenceTitle = ' ' + normalizedTitle(r.text) + ' '
      const matches = available.flatMap(p => {
        const matched_by = doi && p.doi === doi ? 'doi'
          : arxiv && p.arxiv === arxiv ? 'arxiv'
          : p.titleKey.length >= 20 && referenceTitle.includes(' ' + p.titleKey + ' ') ? 'title' : null
        return matched_by ? [{ id: p.id, title: p.title, matched_by }] : []
      })
      const ordered = matches.filter(match => match.matched_by !== 'title').concat(matches.filter(match => match.matched_by === 'title'))
      return { label: r.label, text: r.text, saved: Boolean(r.saved), cited_by: citedBy.get(r.id),
        library_matches: ordered.length ? ordered.slice(0, 5) : undefined }
    }) }
  }))
  app.put(routes.saveReference.path, endpoint('saveReference', ({ params: { id }, body }) => {
    row(db, 'SELECT 1 FROM papers WHERE id=?', id)
    if (body.saved) {
      row(db, 'SELECT 1 FROM refs WHERE paper_id=? AND text=?', id, body.text)
      run(db, 'INSERT OR IGNORE INTO reading_list_refs(paper_id,text) VALUES(?,?)', id, body.text)
    } else {
      run(db, 'DELETE FROM reading_list_refs WHERE paper_id=? AND text=?', id, body.text)
    }
    return new Outcome(204)
  }))
}
