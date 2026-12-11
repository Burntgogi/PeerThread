import type { Hono } from 'hono'
import { routes } from '@xpaper/shared'
import { all, row, run, type DB } from '../db/store.ts'
import { citationToken, excerpts, excerptSelect, notesSql, noteTags } from '../db/excerpts.ts'
import { conflict, endpoint, invalid, now } from '../http.ts'
import { orderedPage } from './library.ts'

export function notes(app: Hono, db: DB) {
  db.function('note_has_tag', { deterministic: true }, (text: string, tag: string) => Number(noteTags(text).includes(tag)))
  db.function('note_search_text', { deterministic: true }, (text: string) => text.normalize('NFC').toLowerCase())
  app.post(routes.selectedExcerpts.path, endpoint('selectedExcerpts', ({ body }) => {
    const keys = [...new Set(body.keys)]
    const rows = all(db, excerptSelect(notesSql) + ' WHERE n.id IN (SELECT CAST(value AS INTEGER) FROM json_each(?))', JSON.stringify(keys))
    const found = new Map(excerpts(db, rows, body.include_context).map(n => [n.key, n]))
    const missing_keys = keys.filter(key => !found.has(key))
    if (missing_keys.length && !body.allow_missing) conflict('excerpt_changed', '선택한 기록이 변경되었습니다. 목록을 새로고침한 뒤 다시 선택해 주세요.')
    return { items: keys.flatMap(key => found.get(key) ?? []), ...(body.allow_missing ? { missing_keys } : {}) }
  }))
  app.put(routes.reviewCitation.path, endpoint('reviewCitation', ({ body }) => {
    const query = excerptSelect(notesSql) + ' WHERE n.id=CAST(? AS INTEGER)'
    return db.transaction(() => {
      const excerpt = row(db, query, body.key)
      if (excerpt.status !== 'ready') conflict('paper_not_ready', '논문 분석이 끝난 뒤 대조해 주세요.')
      if (!excerpt.page || excerpt.page > excerpt.page_count || citationToken(excerpt) !== body.token)
        conflict('excerpt_changed', '원문 위치가 바뀌었습니다. 다시 열어 확인해 주세요.')
      const args = [excerpt.paper_id, excerpt.page, excerpt.quote] as const
      if (body.review) {
        if (excerpt.pdf_state !== 'kept') conflict('pdf_dropped', '원본 PDF를 다시 첨부한 뒤 대조해 주세요.')
        if (body.review.end_page < excerpt.page || body.review.end_page > excerpt.page_count)
          invalid('마지막 PDF 쪽이 인용 범위를 벗어납니다.')
        run(db, `INSERT INTO citation_reviews(paper_id,page,source_text,quote,end_page,checked_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(paper_id,page,source_text) DO UPDATE SET quote=excluded.quote,end_page=excluded.end_page,checked_at=excluded.checked_at`,
        ...args, body.review.quote, body.review.end_page, now())
      } else run(db, 'DELETE FROM citation_reviews WHERE paper_id=? AND page=? AND source_text=?', ...args)
      return excerpts(db, [row(db, query, body.key)])[0]
    })()
  }))
  app.get(routes.notes.path, endpoint('notes', ({ query }) => {
    const conditions = []
    const args: unknown[] = []
    if (!query.include_likes) conditions.push("n.kind!='highlight'")
    if (query.paper_id) {
      conditions.push('n.paper_id=?')
      args.push(query.paper_id)
    }
    const terms = [...new Set(query.q?.normalize('NFC').toLowerCase().trim().split(/\s+/u).filter(Boolean) ?? [])]
    if (terms.length) {
      conditions.push(`NOT EXISTS (
        SELECT 1 FROM json_each(?) term
        WHERE instr(note_search_text(n.text || ' ' || n.quote || ' ' ||
          coalesce(CASE WHEN c.end_page BETWEEN n.page AND p.page_count THEN c.quote END,'') ||
          ' ' || p.title || ' ' || coalesce(n.reply_text,'')), term.value)=0
      )`)
      args.push(JSON.stringify(terms))
    }
    if (query.tag) {
      conditions.push('note_has_tag(n.text,?)')
      args.push(query.tag.replace(/^#/u, '').normalize('NFC').toLowerCase())
    }
    const page = orderedPage(db, excerptSelect(notesSql) + (conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''), args, query,
      ['notes', query.paper_id, terms, query.tag, query.limit, !!query.include_likes])
    return { ...page, items: excerpts(db, page.items, query.include_context) }
  }))
}
