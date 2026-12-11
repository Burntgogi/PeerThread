import type { Paper } from '@xpaper/shared'
import { abstractEnd, abstractLanguage, abstractNote, abstractStart, firstPageAbstract } from '@xpaper/shredder'
import { all, row, type DB } from './store.ts'

export type AbstractKind = 'explicit' | 'inferred' | 'none'

type SavedCard = { thread_id: number | null; section_id: number; text: string; kind: string; page: number; src_start: number | null; src_end: number | null; height: number | null }

const cardFields = `s.thread_id,s.section_id,s.text,s.kind,s.src_start,s.src_end,json_extract(s.source,'$.page') AS page,
  json_extract(s.source,'$.bbox[3]')-json_extract(s.source,'$.bbox[1]') AS height`

function paragraphs(cards: SavedCard[]) {
  const blocks: SavedCard[] = []
  for (const card of cards) {
    const previous = blocks.at(-1)
    if (previous?.thread_id != null && previous.thread_id === card.thread_id) {
      previous.text += (previous.src_end !== null && previous.src_end === card.src_start ? '' : ' ') + card.text
      previous.src_end = card.src_end
      if ((card.height ?? 0) > (previous.height ?? 0)) previous.height = card.height
    } else blocks.push({ ...card })
  }
  return blocks
}

export function readAbstract(db: DB, item: Paper, hasOriginal: (sha256: string) => boolean) {
  const { abstract_kind, sha256 } = row<{ abstract_kind: AbstractKind | null; sha256: string }>(db,
    'SELECT abstract_kind,sha256 FROM papers WHERE id=?', item.id)
  if (abstract_kind) return { abstract: item.abstract, abstract_kind, abstract_recovery: null }

  const abstract_recovery = item.pdf_state === 'kept' && hasOriginal(sha256) ? 'available' : 'needs_pdf'
  const cards = all<SavedCard>(db, `SELECT ${cardFields} FROM sections o JOIN posts s ON s.section_id=o.id
    WHERE o.paper_id=? AND o.kind='abstract' AND s.seq BETWEEN o.first_seq AND min(o.last_seq,o.first_seq+180) ORDER BY s.seq`, item.id)
  const blocks = paragraphs(cards)
  const lang = item.lang ?? 'en'
  for (let i = 0; i < blocks.length; i++) {
    const start = abstractStart(blocks[i].text)
    if (!start) continue
    const parts = start.inline ? [start.inline] : []
    for (let j = i + 1; j < blocks.length; j++) {
      const block = blocks[j]
      if (block.section_id !== blocks[i].section_id || block.kind === 'heading' || block.kind === 'media' ||
        abstractEnd(block.text) || block.page > blocks[i].page + 2) break
      if (!abstractNote(block.text)) parts.push(block.text.replace(/(?<=[.!?])\s+KEYWORDS\s*$/u, ''))
    }
    const text = parts.join('\n\n')
    if (text && abstractLanguage(text, start.label) === lang) return { abstract: text, abstract_kind: 'legacy', abstract_recovery }
  }
  if (item.abstract === null && !cards.length) {
    const front = paragraphs(all<SavedCard>(db, `SELECT ${cardFields} FROM posts s WHERE s.paper_id=?
      AND s.seq BETWEEN 1 AND 180 AND json_extract(s.source,'$.page')<=2 ORDER BY s.seq`, item.id))
    if (front[0]?.kind === 'heading') {
      // Legacy cards retain block bounds, but lack the font and line metadata used to confirm prose.
      const abstract = firstPageAbstract(front.slice(1).map(block => ({ ...block, prose: (block.height ?? 0) >= 36 })))
      if (abstract) return { abstract, abstract_kind: 'inferred', abstract_recovery }
    }
  }
  return { abstract: null, abstract_kind: 'none', abstract_recovery }
}
