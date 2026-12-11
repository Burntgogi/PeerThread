import type { AgentTool } from '@earendil-works/pi-agent-core'
import { int, obj, opt, str } from '@earendil-works/pi-schema'
import { all, get, parse, row, type DB, type Row } from '../db/store.ts'

const postsParams = obj({ from_seq: opt(int({ minimum: 1 })), to_seq: opt(int({ minimum: 1 })), section_id: opt(int({ minimum: 1 })) })
const searchParams = obj({ q: str({ minLength: 1, maxLength: 160 }) })
const refParams = obj({ ref_id: opt(int({ minimum: 1 })), label: opt(str({ minLength: 1, maxLength: 120 })) })
const mediaParams = obj({ post_id: int({ minimum: 1 }) })

export function paperTools(db: DB, paperId: number, status: (text: string) => void, rememberSource?: (seq: number, page: number | null) => void,
  onRead?: () => void) {
  const revealed = () => row(db, 'SELECT revealed_seq FROM papers WHERE id=?', paperId).revealed_seq as number
  function source(r: Row) {
    const page = parse<{ page: number } | null>(r.source, null)?.page ?? null
    rememberSource?.(r.seq, page)
    return { seq: r.seq, page }
  }
  const excerpt = (r: Row, readTo: number) => ({
    post_id: r.id, ...source(r), section_id: r.section_id, kind: r.kind, text: String(r.text).slice(0, 260), unrevealed: r.seq > readTo,
  })
  function tool<S extends object>(name: string, description: string, parameters: S, read: (args: Parameters<AgentTool<S>['execute']>[1]) => unknown): AgentTool<S> {
    return {
      name, label: name, description, parameters,
      async execute(_id, args, signal) {
        signal?.throwIfAborted()
        const result = read(args)
        onRead?.()
        return { content: [{ type: 'text', text: JSON.stringify({ quoted_paper_data: result }) }], details: {} }
      },
    }
  }
  return [
    tool('get_posts', 'Read up to 12 original posts with from_seq and to_seq (inclusive), or with section_id alone.', postsParams, args => {
      const { section_id, from_seq, to_seq } = args
      if (section_id === undefined ? from_seq === undefined || to_seq === undefined || from_seq > to_seq : from_seq !== undefined || to_seq !== undefined) {
        throw new Error('Pass either from_seq and to_seq, or section_id.')
      }
      const section = section_id === undefined ? undefined : get(db, 'SELECT ord,first_seq,last_seq FROM sections WHERE paper_id=? AND id=?', paperId, section_id)
      if (section_id !== undefined && !section) return []
      status(section ? '📄 ' + (section.ord + 1) + '절을 읽는 중' : '📄 원문 게시물을 읽는 중')
      const from = from_seq ?? section!.first_seq
      const to = to_seq ?? section!.last_seq
      const readTo = revealed()
      return all(db, 'SELECT * FROM posts WHERE paper_id=? AND seq BETWEEN ? AND ? ORDER BY seq LIMIT 12',
        paperId, from, to).map(r => excerpt(r, readTo))
    }),
    tool('search_paper', 'Find up to 6 matching original posts by keywords.', searchParams, ({ q }) => {
      status('🔎 논문에서 검색하는 중')
      const words = q.match(/[\p{L}\p{N}\p{M}]+/gu)
      if (!words?.length) return []
      const match = words.slice(0, 10).map(word => '"' + word + '"').join(' AND ')
      const readTo = revealed()
      return all(db, 'SELECT s.* FROM posts_fts JOIN posts s ON s.id=posts_fts.rowid WHERE posts_fts MATCH ? AND s.paper_id=? AND s.seq IS NOT NULL ORDER BY rank LIMIT 6',
        match, paperId).map(r => excerpt(r, readTo))
    }),
    tool('get_reference', 'Read one reference by paper-local reference ID or citation label.', refParams, args => {
      if ((args.ref_id === undefined) === (args.label === undefined)) throw new Error('Pass either ref_id or label.')
      status('📚 참고문헌을 읽는 중')
      const ref = args.ref_id !== undefined
        ? get(db, 'SELECT id,label,text FROM refs WHERE paper_id=? AND id=?', paperId, args.ref_id)
        : get(db, 'SELECT id,label,text FROM refs WHERE paper_id=? AND label=? COLLATE NOCASE', paperId, args.label)
      return ref ? { ...ref, text: ref.text.slice(0, 1600) } : null
    }),
    tool('get_media', 'Read media caption, alt text, and up to four surrounding original posts.', mediaParams, ({ post_id }) => {
      status('🖼️ 미디어 설명을 읽는 중')
      const mediaPost = get(db, "SELECT seq,meta,source FROM posts WHERE paper_id=? AND id=? AND kind='media'", paperId, post_id)
      if (!mediaPost) return null
      const readTo = revealed()
      const media = parse<{ media?: { caption: string | null; alt_text: string } }>(mediaPost.meta, {}).media
      if (!media) return null
      return {
        ...source(mediaPost), unrevealed: mediaPost.seq > readTo,
        caption: media.caption?.slice(0, 600) ?? null, alt_text: media.alt_text.slice(0, 1200),
        surrounding: all(db, 'SELECT * FROM posts WHERE paper_id=? AND seq BETWEEN ? AND ? AND seq!=? ORDER BY seq',
          paperId, mediaPost.seq - 2, mediaPost.seq + 2, mediaPost.seq).map(r => excerpt(r, readTo)),
      }
    }),
  ]
}
