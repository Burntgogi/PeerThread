import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, createReadStream, createWriteStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync,
  readdirSync, renameSync, rmSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import Busboy from 'busboy'
import { routes } from '@xpaper/shared'
import { Fault, invalid } from '../http.ts'
import { all, get, row, run, type DB } from '../db/store.ts'

const fileLimit = 100 * 1024 * 1024
const bodyLimit = fileLimit + 1024 * 1024
const large = () => new Fault(413, 'file_too_large', 'PDF는 100 MiB까지 업로드할 수 있습니다.')
const notPdf = () => new Fault(400, 'not_a_pdf', 'PDF 파일을 선택해 주세요.')
const hashPattern = /^[0-9a-f]{64}$/

function directory(path: string): void {
  const parent = dirname(path)
  if (parent !== path) directory(parent)
  if (!existsSync(path)) mkdirSync(path)
  const info = lstatSync(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid data directory')
}

export function regular(path: string) {
  try {
    const info = lstatSync(path)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid storage file')
    return info
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export function storagePaths(dir: string) {
  const root = resolve(dir)
  const pdfs = join(root, 'pdfs')
  const tmp = join(root, 'tmp')
  directory(pdfs)
  directory(tmp)
  for (const file of ['xpaper.db', 'xpaper.db-wal', 'xpaper.db-shm', 'secrets.json']) regular(join(root, file))
  return {
    root, pdfs, tmp,
    pdf(hash: string) {
      if (!hashPattern.test(hash)) throw new Error('Invalid content hash')
      directory(pdfs)
      const path = join(pdfs, hash + '.pdf')
      regular(path)
      return path
    },
  }
}
export type Paths = ReturnType<typeof storagePaths>

export async function receivePdf(request: Request, paths: Paths) {
  if (Number(request.headers.get('content-length')) > bodyLimit) throw large()
  if (!request.body) invalid()
  const contentType = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data\b/i.test(contentType)) invalid()
  let parser
  try {
    parser = Busboy({ headers: { 'content-type': contentType }, defParamCharset: 'utf8', limits: {
      files: 1, fileSize: fileLimit + 1, fields: 1, fieldSize: 40, parts: 3,
    } })
  } catch { return invalid() }
  directory(paths.tmp)
  const path = join(paths.tmp, randomUUID() + '.part')
  let filename = ''
  let collectionId: number | undefined
  let fileWork: Promise<void> | undefined
  let failed: Fault | undefined
  let signature = Buffer.alloc(0)
  const hash = createHash('sha256')
  let bytes = 0
  let total = 0
  parser.on('field', (name, value, info) => {
    const schema = routes.uploadPaper.body.shape.collection_id
    const parsed = schema.safeParse(value)
    if (name !== 'collection_id' || info.valueTruncated || !parsed.success) {
      failed ??= new Fault(400, 'invalid_request', '업로드 항목을 확인해 주세요.')
    } else collectionId = parsed.data
  })
  for (const event of ['fieldsLimit', 'filesLimit', 'partsLimit']) parser.on(event, () => {
    failed ??= new Fault(400, 'invalid_request', '파일 한 개만 업로드할 수 있습니다.')
  })
  parser.on('file', (name, file, info) => {
    if (name !== 'file' || !info.filename) {
      failed ??= new Fault(400, 'invalid_request', '업로드 파일 항목을 확인해 주세요.')
      file.resume()
      return
    }
    filename = info.filename.normalize('NFC').slice(0, 300)
    file.on('limit', () => { failed ??= large() })
    fileWork = pipeline(file, new Transform({
      transform(chunk: Buffer, _, callback) {
        bytes += chunk.length
        if (bytes > fileLimit) { callback(large()); return }
        if (signature.length < 5) signature = Buffer.concat([signature, chunk.subarray(0, 5 - signature.length)])
        hash.update(chunk)
        callback(null, chunk)
      },
    }), createWriteStream(path, { flags: 'wx' }), { signal: request.signal })
    // Attach a rejection handler immediately while the multipart parser is still running.
    void fileWork.catch(error => { parser.destroy(error) })
  })
  const stream = Readable.fromWeb(request.body as import('node:stream/web').ReadableStream)
  try {
    await pipeline(stream, new Transform({
      transform(chunk: Buffer, _, callback) {
        total += chunk.length
        if (total > bodyLimit) callback(large())
        else callback(null, chunk)
      },
    }), parser, { signal: request.signal })
    await fileWork
    if (failed) throw failed
    if (!fileWork || signature.toString('ascii') !== '%PDF-') throw notPdf()
    return { path, filename, bytes, sha: hash.digest('hex'), collectionId }
  } catch (error) {
    await fileWork?.catch(() => {})
    rmSync(path, { force: true })
    if (error instanceof Fault) throw error
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw error
    return invalid('업로드가 중단되었거나 multipart 형식이 올바르지 않습니다.')
  }
}

export function keepOriginal(paths: Paths, sha: string, temporary: string, bytes: number) {
  const path = paths.pdf(sha)
  const existing = regular(path)
  if (existing?.size === bytes) return path
  renameSync(temporary, path)
  return path
}

export function removeOriginal(paths: Paths, sha: string) {
  rmSync(paths.pdf(sha), { force: true })
}

export function reconcile(db: DB, paths: Paths, nowMs = Date.now()) {
  directory(paths.tmp)
  directory(paths.pdfs)
  for (const file of readdirSync(paths.tmp)) {
    if (!/^[\da-f-]{36}\.part$/u.test(file)) continue
    const path = join(paths.tmp, file)
    const info = regular(path)
    if (info && nowMs - info.mtimeMs > 60 * 60 * 1000) rmSync(path)
  }
  for (const file of readdirSync(paths.pdfs)) {
    if (!/^[0-9a-f]{64}\.pdf$/.test(file)) continue
    const sha = file.slice(0, 64)
    if (!get(db, "SELECT 1 FROM papers WHERE sha256=? AND pdf_state='kept'", sha)) removeOriginal(paths, sha)
  }
  for (const r of all(db, "SELECT id,sha256 FROM papers WHERE pdf_state='kept'")) {
    if (!regular(paths.pdf(r.sha256))) run(db, "UPDATE papers SET pdf_state='dropped',pdf_bytes=0 WHERE id=?", r.id)
  }
}
const sumFiles = (dir: string) => readdirSync(dir).reduce((sum, path) => {
  const file = lstatSync(join(dir, path))
  return sum + (file.isFile() ? file.size : 0)
}, 0)
export function storageUsage(db: DB, paths: Paths) {
  const size = (name: string) => regular(join(paths.root, name))?.size ?? 0
  directory(paths.pdfs)
  directory(paths.tmp)
  return {
    db_bytes: size('xpaper.db'), wal_bytes: size('xpaper.db-wal'), shm_bytes: size('xpaper.db-shm'),
    pdf_bytes: sumFiles(paths.pdfs), tmp_bytes: sumFiles(paths.tmp), cache_bytes: 0,
    papers: row(db, 'SELECT count(*) AS total FROM papers').total,
    posts: row(db, 'SELECT count(*) AS total FROM posts').total,
  }
}

export function pdfResponse(paths: Paths, sha: string, range: string | undefined, head = false) {
  let fd: number
  try { fd = openSync(paths.pdf(sha), 'r') } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Fault(409, 'pdf_dropped', '원본 PDF를 다시 첨부해 주세요.')
    throw error
  }
  const size = fstatSync(fd).size
  const headers = new Headers({
    'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff',
  })
  let start = 0
  let end = size - 1
  if (range !== undefined) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/i)
    const suffix = match && !match[1] ? Number(match[2]) : null
    start = suffix !== null ? Math.max(0, size - suffix) : Number(match?.[1])
    end = suffix !== null || !match?.[2] ? size - 1 : Math.min(size - 1, Number(match[2]))
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start >= size || end < start) {
      closeSync(fd)
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  headers.set('Content-Length', String(end - start + 1))
  if (head) {
    closeSync(fd)
    return new Response(null, { status: range === undefined ? 200 : 206, headers })
  }
  const stream = createReadStream('', { fd, start, end, autoClose: true })
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: range === undefined ? 200 : 206, headers })
}

