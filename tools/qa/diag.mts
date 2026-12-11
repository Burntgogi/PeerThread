import { extractPdf } from '../../apps/server/src/ingest/pdf.ts'
import { shred } from '../../packages/shredder/src/index.ts'
import { charLen } from '../../packages/shared/src/index.ts'
const file = process.argv[2]
const doc = await extractPdf(file)
const { posts, sections, refs, warnings } = shred(doc)
const text = posts.filter(p => p.kind === 'text' || p.kind === 'list')
const ok = text.filter(p => charLen(p.text) >= 40 && charLen(p.text) <= 200).length
const kinds = {}; for (const p of posts) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1
console.log({ pages: doc.pageCount, posts: posts.length, kinds, ratio: (ok / text.length * 100).toFixed(1) + '%', sections: sections.length, refs: refs.length, warnings: warnings.length })
const perPage = {}; for (const p of posts) perPage[p.source.page] = (perPage[p.source.page] ?? 0) + 1
console.log('posts per page', JSON.stringify(perPage))
const numeric = posts.filter(p => p.kind !== 'media' && /^[\d\s.,%±×x+\-–()\[\]/:]+$/u.test(p.text))
console.log('numeric-only posts', numeric.length, numeric.slice(0, 15).map(p => `#${p.seq}p${p.source.page}:${JSON.stringify(p.text)}`).join(' '))
const short = text.filter(p => charLen(p.text) < 25)
console.log('short (<25) text posts', short.length, short.slice(0, 25).map(p => `#${p.seq}p${p.source.page}:${JSON.stringify(p.text)}`).join(' '))
const heads = posts.filter(p => p.kind === 'heading')
console.log('headings', heads.length, heads.slice(0, 40).map(p => `#${p.seq}p${p.source.page}:${JSON.stringify(p.text.slice(0, 40))}`).join(' '))
for (const p of posts.filter(p => p.kind === 'media')) console.log('MEDIA', p.seq, 'p' + p.media.page, p.media.type, p.media.label, p.media.display, JSON.stringify(p.media.bbox?.map(Math.round)), 'alt', charLen(p.media.alt_text))
console.log('section titles', sections.map(s => s.title.slice(0, 30)).join(' | '))
