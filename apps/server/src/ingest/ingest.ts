import { Worker } from 'node:worker_threads'
import { type shred, type shredAbstract } from '@xpaper/shredder'
import { Fault, now, type Emit } from '../http.ts'
import { all, get, insert, json, notify, paper, run, settings, type DB } from '../db/store.ts'
import { removeOriginal, type Paths } from './storage.ts'
import { prepareRevision, finishRevision } from './reanalysis.ts'
import type { PdfWork } from './worker.ts'

type Result = ReturnType<typeof shred>
type AbstractResult = ReturnType<typeof shredAbstract>
type WorkerMessage =
  | { stage: 'structure' | 'shred'; progress: number }
  | { error: { code: string; message: string } }
  | { result: Result; pageCount: number }

const maxWorkers = 2
const workerTimeout = 45_000

function startPdfWorker(data: PdfWork) {
  const built = import.meta.url.endsWith('.js')
  const source = new URL(built ? './worker.js' : './worker.ts', import.meta.url)
  const entry = built ? source : new URL('data:text/javascript,' + encodeURIComponent(
    'import { tsImport } from ' + JSON.stringify(import.meta.resolve('tsx/esm/api')) +
    '; await tsImport(' + JSON.stringify(source.href) + ', ' + JSON.stringify(import.meta.url) + ')'))
  const worker = new Worker(entry, {
    workerData: data, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true, stderr: true,
  })
  worker.stdout.resume()
  worker.stderr.resume()
  return worker
}

export class Ingest {
  private active = new Map<number, Worker>()
  private abstractJobs = new Map<number, { cancel: () => Promise<void>; result: Promise<AbstractResult> }>()
  private closingAbstractWorkers = new Map<Worker, { id: number; finished: Promise<void> }>()
  private closed = false
  constructor(private db: DB, private paths: Paths, private emit: Emit) {}

  stop() {
    this.closed = true
    for (const worker of this.active.values()) void worker.terminate()
    this.active.clear()
    for (const { cancel } of this.abstractJobs.values()) void cancel()
  }

  private atCapacity() { return this.active.size + this.abstractJobs.size + this.closingAbstractWorkers.size >= maxWorkers }

  pump() {
    if (this.closed) return
    for (const r of all(this.db, "SELECT id,sha256,revision,post_count FROM papers WHERE status='ingesting' ORDER BY id")) {
      if (this.atCapacity()) break
      if (this.active.has(r.id) || this.abstractJobs.has(r.id)) continue
      this.launch(r.id, r.sha256, r.revision, r.post_count > 0)
    }
  }

  async recoverAbstract(id: number, hash: string, lang: 'ko' | 'en'): Promise<AbstractResult> {
    const pending = this.abstractJobs.get(id)
    if (pending) return pending.result
    if (this.closed || this.atCapacity()) {
      throw new Fault(429, 'pdf_workers_busy', 'PDF 분석이 진행 중입니다. 잠시 뒤 다시 시도해 주세요.')
    }
    const worker = startPdfWorker({ path: this.paths.pdf(hash), abstractLanguage: lang })
    let cancel!: () => Promise<void>
    const result = new Promise<AbstractResult>((resolve, reject) => {
      let finished: Promise<void> | undefined
      const settle = (complete: () => void) => {
        if (finished) return finished
        clearTimeout(timeout)
        this.abstractJobs.delete(id)
        finished = worker.terminate().catch(() => {}).then(() => {
          this.closingAbstractWorkers.delete(worker)
          complete()
          this.pump()
        })
        this.closingAbstractWorkers.set(worker, { id, finished })
        return finished
      }
      const fail = (error: Fault) => settle(() => reject(error))
      cancel = () => fail(new Fault(409, 'abstract_cancelled', '초록 가져오기가 중단되었습니다.'))
      const failure = () => void fail(new Fault(500, 'abstract_failed', '초록을 읽지 못했습니다.'))
      const timeout = setTimeout(() => void fail(new Fault(500, 'abstract_timeout', '초록을 읽는 시간이 초과되었습니다.')), workerTimeout)
      timeout.unref()
      worker.once('message', (message: { result: AbstractResult } | { error: { code: string; message: string } }) => {
        if ('result' in message) void settle(() => {
          if (this.closed) reject(new Fault(409, 'abstract_cancelled', '초록 가져오기가 중단되었습니다.'))
          else resolve(message.result)
        })
        else void fail(new Fault(500, message.error.code, message.error.message))
      })
      worker.once('error', failure)
      worker.once('exit', failure)
    })
    this.abstractJobs.set(id, { cancel, result })
    return result
  }

  private launch(id: number, hash: string, revision: number, reanalysis: boolean) {
    const config = settings(this.db)
    let worker: Worker
    try {
      worker = startPdfWorker({ path: this.paths.pdf(hash), settings: config.shred })
    } catch {
      this.fail(id, 'ingest_failed', 'PDF 분석을 시작하지 못했습니다.')
      return
    }
    this.active.set(id, worker)
    this.emit('paper.ingest', { paper_id: id, revision, stage: 'extract', progress: 0 })
    const settle = (fn: () => void) => {
      if (this.active.get(id) !== worker) return
      clearTimeout(timeout)
      this.active.delete(id)
      void worker.terminate()
      if (this.closed || !get(this.db, "SELECT 1 FROM papers WHERE id=? AND status='ingesting'", id)) { this.pump(); return }
      try { fn() } catch { this.fail(id, 'ingest_failed', '분석 결과를 저장하지 못했습니다.') }
      this.pump()
    }
    const timeout = setTimeout(() => settle(() => this.fail(id, 'ingest_timeout', 'PDF 분석 시간이 초과되었습니다.')), workerTimeout)
    timeout.unref()
    worker.on('message', (message: WorkerMessage) => {
      if ('stage' in message) {
        if (this.active.get(id) === worker && get(this.db, 'SELECT 1 FROM papers WHERE id=?', id)) {
          this.emit('paper.ingest', { paper_id: id, revision, stage: message.stage, progress: message.progress })
        }
      } else if ('error' in message) {
        settle(() => this.fail(id, message.error.code, message.error.message))
      } else settle(() => {
        this.emit('paper.ingest', { paper_id: id, revision, stage: 'index', progress: 0.95 })
        const notification = this.publish(id, message.result, message.pageCount, config.shred)
        if (!reanalysis && !config.storage.keep_pdf) {
          run(this.db, "UPDATE papers SET pdf_state='dropped',pdf_bytes=0 WHERE id=?", id)
          try { removeOriginal(this.paths, hash) } catch { /* maintenance reconciles */ }
        }
        this.emit('paper.updated', { paper: paper(this.db, id) })
        this.emit('notification.created', notification)
      })
    })
    const workerFailed = () => settle(() => this.fail(id, 'ingest_failed', 'PDF 분석이 중단되었습니다.'))
    worker.once('error', workerFailed)
    worker.once('exit', workerFailed)
  }

  abort(id: number) {
    const worker = this.active.get(id)
    if (worker) return worker.terminate()
    void this.abstractJobs.get(id)?.cancel()
    const stopping = [...this.closingAbstractWorkers.values()].filter(job => job.id === id).map(job => job.finished)
    if (stopping.length) return Promise.all(stopping)
  }

  private fail(id: number, code: string, message: string) {
    const notification = this.db.transaction(() => {
      run(this.db, "UPDATE papers SET status=CASE WHEN post_count>0 THEN 'ready' ELSE 'failed' END,error_code=?,error=? WHERE id=?", code, message, id)
      return notify(this.db, 'paper_failed', id, message)
    })()
    this.emit('paper.updated', { paper: paper(this.db, id) })
    this.emit('notification.created', notification)
  }

  private publish(id: number, result: Result, pageCount: number, options: unknown) {
    return this.db.transaction(() => {
      const { posts, sections, refs, title, authors, warnings, abstract, abstract_kind, lang, normalizedText } = result
      const previous = get(this.db, 'SELECT title,authors,extraction FROM papers WHERE id=?', id)!
      const original = JSON.parse(previous.extraction ?? '{}')
      const revision = prepareRevision(this.db, id, result)
      const sectionIds = sections.map((section, ord) => insert(this.db,
        'INSERT INTO sections(paper_id,ord,level,title,kind,first_seq,last_seq) VALUES(?,?,?,?,?,?,?)',
        id, ord, section.level, section.title, section.kind, section.first_seq, section.last_seq))
      const refIds = new Map(refs.map(ref => [ref.label, insert(this.db, 'INSERT INTO refs(paper_id,label,text) VALUES(?,?,?)', id, ref.label, ref.text)]))
      const created = now()
      const statement = this.db.prepare(`INSERT INTO posts(id,paper_id,seq,section_id,thread_id,thread_pos,thread_len,author_type,kind,status,text,source,src_start,src_end,meta,created_at)
        VALUES(?,?,?,?,?,?,?,'paper',?,'done',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        seq=excluded.seq,section_id=excluded.section_id,thread_id=excluded.thread_id,thread_pos=excluded.thread_pos,
        thread_len=excluded.thread_len,kind=excluded.kind,text=excluded.text,source=excluded.source,
        src_start=excluded.src_start,src_end=excluded.src_end,meta=excluded.meta`)
      const ids = new Map<number, number>()
      for (const post of posts) {
        for (const citation of post.meta.citations) Object.assign(citation, { ref_id: refIds.get(citation.label) ?? null })
        const reusedId = revision?.ids.get(post.seq)
        const saved = statement.run(reusedId ?? null, id, post.seq, sectionIds[post.section], post.thread, post.pos, post.len, post.kind, post.text,
          json(post.source), post.src_start, post.src_end, json({ ...post.meta, media: post.media }), created)
        ids.set(post.seq, reusedId ?? Number(saved.lastInsertRowid))
      }
      for (const post of posts) {
        if (!post.mediaRefs && !post.mentionedBy) continue
        run(this.db, 'UPDATE posts SET meta=? WHERE id=?', json({ ...post.meta, media: post.media,
          media_refs: post.mediaRefs?.map(seq => ids.get(seq)), mentioned_by: post.mentionedBy?.map(seq => ids.get(seq)),
        }), ids.get(post.seq))
      }
      if (revision) finishRevision(this.db, id, revision, result)
      run(this.db, `UPDATE papers SET title=COALESCE(?,title), authors=COALESCE(?,authors), warnings=?, abstract=?, abstract_kind=?, lang=?, normalized_text=?,
        extraction=?, page_count=?, post_count=?, read_seq=?, resume_seq=?, resume_at=0, revealed_seq=?, revision=COALESCE(?,revision),
        status='ready',error_code=NULL,error=NULL WHERE id=?`,
        !revision || previous.title === original.title ? title : null,
        !revision || previous.authors === json(original.authors) ? json(authors) : null,
        json(warnings), abstract, abstract_kind, lang, normalizedText,
        json({ pdfjs: '6.5.438', shred_version: 3, node: process.versions.node, icu: process.versions.icu, options, title, authors }),
        pageCount, posts.length, revision?.read ?? 0, revision?.resume ?? 0, revision?.revealed ?? 0, revision?.number ?? null, id)
      return notify(this.db, 'paper_ready', id, '논문 분석이 완료되었습니다.')
    })()
  }
}

