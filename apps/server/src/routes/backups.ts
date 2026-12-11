import type { Hono } from 'hono'
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { extract, pack } from 'tar-stream'
import { routes } from '@xpaper/shared'
import { Fault, conflict, endpoint, invalid, missing } from '../http.ts'
import { backupFilePattern, createBackup, restoreBackup, verifyBackup } from '../db/backup.ts'

const maxArchiveBytes = 20 * 1024 ** 3
const tooLarge = () => new Fault(413, 'backup_too_large', '설정 화면에서는 20 GiB까지 처리할 수 있습니다. 큰 서재는 CLI를 사용해 주세요.')
const discard = async (dir: string) => { await rm(dir, { recursive: true, force: true }).catch(() => {}) }

async function archiveFiles(snapshot: string) {
  const entries = await readdir(snapshot)
  const pdfs = entries.includes('pdfs') ? await readdir(join(snapshot, 'pdfs')) : []
  const names = ['manifest.json', 'xpaper.db', ...pdfs.map(name => 'pdfs/' + name)]
  const files = await Promise.all(names.map(async name => ({ name, size: (await stat(join(snapshot, name))).size })))
  const length = files.reduce((bytes, entry) => bytes + 512 + Math.ceil(entry.size / 512) * 512, 1024)
  if (length > maxArchiveBytes) throw tooLarge()
  return { files, length }
}

async function unpack(request: Request, dir: string) {
  if (!request.body || request.headers.get('content-type') !== 'application/x-tar') invalid('서재 백업 .tar 파일을 선택해 주세요.')
  if (Number(request.headers.get('content-length')) > maxArchiveBytes) throw tooLarge()
  await mkdir(join(dir, 'pdfs'))
  const parser = extract()
  const seen = new Set<string>()
  parser.on('entry', (header, stream, next) => {
    const allowed = header.name === 'manifest.json' || backupFilePattern.test(header.name)
    const entryLimit = header.name === 'manifest.json' ? 20 * 1024 ** 2
      : header.name.startsWith('pdfs/') ? 100 * 1024 ** 2 : maxArchiveBytes
    if (header.type !== 'file' || !allowed || seen.has(header.name) ||
      !Number.isSafeInteger(header.size) || header.size! <= 0 || header.size! > entryLimit) {
      next(new Error('Invalid archive entry'))
      return
    }
    seen.add(header.name)
    void pipeline(stream, createWriteStream(join(dir, header.name), { flags: 'wx' }), { signal: request.signal })
      .then(() => next(), error => next(error))
  })
  let size = 0
  const limit = new Transform({
    transform(chunk: Buffer, _, next) {
      size += chunk.byteLength
      if (size > maxArchiveBytes) next(tooLarge())
      else next(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>), limit, parser, { signal: request.signal })
  } catch (error) {
    if (error instanceof Fault) throw error
    invalid('백업 파일의 형식이나 파일 목록이 올바르지 않습니다.')
  }
}

export function backupRoutes(app: Hono, root: string) {
  let pending: { token: string; temp: string; plan: Awaited<ReturnType<typeof archiveFiles>>; timer: NodeJS.Timeout } | undefined
  let preparing = false
  let receiving = false
  app.post(routes.prepareBackup.path, endpoint('prepareBackup', async ({ body }, c) => {
    if (preparing) conflict('backup_busy', '서재 백업을 준비하거나 전송하고 있습니다.')
    preparing = true
    let temp: string | undefined
    try {
      if (pending) {
        clearTimeout(pending.timer)
        await discard(pending.temp)
        pending = undefined
      }
      temp = await mkdtemp(join(tmpdir(), 'xpaper-export-'))
      const snapshot = join(temp, 'library')
      await createBackup(root, snapshot, body.include_pdfs)
      const plan = await archiveFiles(snapshot)
      if (c.req.raw.signal.aborted) throw new Error('Download request closed')
      const token = randomUUID()
      const folder = temp
      const timer = setTimeout(() => {
        if (pending?.token === token) {
          pending = undefined
          void discard(folder)
        }
      }, 10 * 60_000)
      timer.unref()
      pending = { token, temp: folder, plan, timer }
      return { token }
    } catch (error) {
      if (temp) await discard(temp)
      if (error instanceof Fault) throw error
      conflict('backup_unavailable', '백업을 만들 수 없습니다. 분석·AI 작업과 저장 공간을 확인해 주세요.')
    } finally { preparing = false }
  }))
  app.get(routes.downloadBackup.path, endpoint('downloadBackup', ({ params }, c) => {
    if (!pending || pending.token !== params.token || preparing) missing()
    const { temp, plan, timer } = pending
    clearTimeout(timer)
    pending = undefined
    preparing = true
    const archive = pack()
    archive.once('close', () => { preparing = false; void discard(temp) })
    void (async () => {
      try {
        for (const file of plan.files) {
          await pipeline(createReadStream(join(temp, 'library', file.name)), archive.entry({ ...file, mode: 0o600 }),
            { signal: c.req.raw.signal })
        }
        archive.finalize()
      } catch (error) { archive.destroy(error instanceof Error ? error : new Error('Backup stream failed')) }
    })()
    const bytes = Readable.from(archive, { objectMode: false })
    return new Response(Readable.toWeb(bytes) as unknown as ReadableStream, { headers: {
      'Content-Type': 'application/x-tar', 'Content-Length': String(plan.length), 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="xpaper-backup-' + new Date().toISOString().slice(0, 10) + '.tar"',
      'X-Content-Type-Options': 'nosniff',
    } })
  }))
  app.post(routes.inspectBackup.path, endpoint('inspectBackup', async ({ query }, c) => {
    if (receiving) conflict('backup_busy', '다른 백업 파일을 확인하고 있습니다.')
    receiving = true
    let temp: string | undefined
    try {
      temp = await mkdtemp(join(tmpdir(), 'xpaper-import-'))
      await unpack(c.req.raw, temp)
      const active = await realpath(root)
      const target = query.restore ? join(dirname(active), basename(active) + '-restored-' + randomUUID().slice(0, 12)) : null
      const manifest = target ? await restoreBackup(temp, target, active) : await verifyBackup(temp)
      return { database_version: manifest.database_version, files: manifest.files.length,
        includes_pdfs: manifest.files.length > 1, restored_path: target }
    } catch (error) {
      if (error instanceof Fault) throw error
      invalid('백업 파일을 확인할 수 없습니다. 파일 지문, 형식과 저장 공간을 확인해 주세요.')
    } finally {
      receiving = false
      if (temp) await discard(temp)
    }
  }))
  return () => {
    if (pending) {
      clearTimeout(pending.timer)
      void discard(pending.temp)
      pending = undefined
    }
  }
}
