import { resolve } from 'node:path'
import { extractPdf } from '../../apps/server/src/ingest/pdf.ts'
import { shred } from '../../packages/shredder/src/index.ts'
import { charLen } from '../../packages/shared/src/index.ts'
for (const id of ['1706.03762', '1512.03385']) {
  const doc = await extractPdf(resolve(`apps/server/test/fixtures/${id}.pdf`))
  const { posts } = shred(doc)
  const text = posts.filter(p => p.kind === 'text' || p.kind === 'list')
  const ok = text.filter(p => charLen(p.text) >= 40 && charLen(p.text) <= 200).length
  // dangling: a thread's last post that doesn't end a sentence while the next thread starts lowercase/[
  let dangling = 0
  for (let i = 0; i + 1 < posts.length; i++) {
    const a = posts[i], b = posts[i + 1]
    if (a.kind === 'text' && b.kind === 'text' && a.thread !== b.thread && !/[.!?:)\]]["'”]*$/.test(a.text) && /^[a-z\[(,;]/.test(b.text)) dangling++
  }
  const threads = new Set(posts.map(p => p.thread)).size
  console.log(id, { posts: posts.length, threads, text: text.length, ratio: (ok / text.length * 100).toFixed(1) + '%', media: posts.filter(p => p.kind === 'media').length, dangling })
}
