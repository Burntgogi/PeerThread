import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import Database from 'better-sqlite3'
import ts from 'typescript'
import { Paper } from '@xpaper/shared'
import { pack } from '@xpaper/shredder'
import { all, get, migrateDatabase, papers, parse, row } from '../../apps/server/src/db/store.ts'

function medianMs(fn: () => unknown) {
  fn()
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now()
    fn()
    return performance.now() - start
  })
  return times.sort((a, b) => a - b)[2]
}

const revision = process.argv[2]
let baseline: typeof pack | undefined
if (revision) {
  assert.match(revision, /^[a-f0-9]{7,40}$/u, 'Pass a Git commit hash for the pre-optimization pack.ts')
  const source = execFileSync('git', ['show', `${revision}:packages/shredder/src/pack.ts`], { encoding: 'utf8' })
  const module = ts.transpileModule(source.replace("'@xpaper/shared'", JSON.stringify(import.meta.resolve('@xpaper/shared'))), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
  }).outputText
  baseline = (await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'))).pack
}
for (const repeated of [250, 1250, 5000]) {
  const text = '연구 조건에서 비교했으며, 다음 실험에서 효과를 확인했고, 참가자별 점수를 기록했다 '.repeat(repeated)
  const checksum = createHash('sha256').update(JSON.stringify(pack(text))).digest('hex')
  if (baseline) assert.deepEqual(pack(text), baseline(text))
  const oldMs = baseline ? medianMs(() => baseline!(text)) : null
  const newMs = medianMs(() => pack(text))
  const change = oldMs === null ? '' : `${oldMs.toFixed(2)} → `
  const ratio = oldMs === null ? '' : ` (${(oldMs / newMs).toFixed(1)}×)`
  console.log(`pack ${text.length} chars: ${change}${newMs.toFixed(2)} ms${ratio}, ${checksum}`)
}

for (const [size, textBytes] of [[24, 128 * 1024], [64, 2 * 1024 * 1024]]) {
  const db = new Database(':memory:')
  try {
    migrateDatabase(db)
    const ids: number[] = []
    db.transaction(() => {
      const insert = db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,normalized_text) VALUES(?,?,'ready',0,?,?)")
      const body = 'x'.repeat(textBytes)
      for (let i = 1; i <= size; i++) ids.push(Number(insert.run(i.toString(16).padStart(64, '0'), 'Paper ' + i,
        '2026-12-01T00:00:00.000Z', body).lastInsertRowid))
    })()
    // Reproduce the previous metadata read, including its per-paper related reads.
    const before = () => ids.map(id => {
      const r = row(db, `SELECT p.*,
        (SELECT count(*) FROM detached_records d WHERE d.paper_id=p.id) AS detached_count,
        (SELECT count(*) FROM likes l JOIN posts s ON s.id=l.post_id WHERE s.paper_id=p.id) AS like_count,
        (SELECT count(*) FROM posts s WHERE s.paper_id=p.id AND s.author_type!='paper') AS reply_count
        FROM papers p WHERE p.id=?`, id)
      const resume = r.status === 'ready' && r.revealed_seq > 0 && !r.finished_at ? get(db,
        `SELECT s.id AS post_id,s.seq,o.title AS section_title,substr(s.text,1,140) AS excerpt,json_extract(s.source,'$.page') AS page
         FROM posts s LEFT JOIN sections o ON o.id=s.section_id WHERE s.paper_id=? AND s.seq=?`, id, r.resume_seq || r.read_seq || 1) : null
      return Paper.parse({ ...r, resume: resume ?? null, authors: parse(r.authors, []), warnings: parse(r.warnings, []), tags: [],
        page_ranges: parse(r.page_ranges, []), collection_ids: all(db,
          'SELECT collection_id FROM collection_papers WHERE paper_id=? ORDER BY collection_id', id).map(item => item.collection_id) })
    })
    const after = () => papers(db, ids)
    assert.deepEqual(after(), before())
    const oldMs = medianMs(before), newMs = medianMs(after)
    console.log(`papers ${size} × ${textBytes} bytes: ${oldMs.toFixed(2)} → ${newMs.toFixed(2)} ms (${(oldMs / newMs).toFixed(1)}×)`)
  } finally {
    db.close()
  }
}
