import { lstat, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, expect } from 'vitest'
import { Hono } from 'hono'
import { pack } from 'tar-stream'
import Database from 'better-sqlite3'
import { createBackup, restoreBackup, verifyBackup } from '../src/db/backup.ts'
import { database, databaseVersion, migrateDatabase } from '../src/db/store.ts'
import { backupRoutes } from '../src/routes/backups.ts'
import { Fault } from '../src/http.ts'

test('backs up WAL, strips device identity, and restores only to a separate path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xpaper-backup-'))
  const active = join(dir, 'active')
  await mkdir(active)
  const db = database(active)
  try {
    const pdf = Buffer.from('%PDF-1.4\nbackup fixture')
    const sha = createHash('sha256').update(pdf).digest('hex')
    const filename = sha + '.pdf'
    await mkdir(join(active, 'pdfs'))
    await writeFile(join(active, 'pdfs', filename), pdf)
    db.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at,revealed_seq,read_seq,page_count,post_count) VALUES(?,'Methods','ready',?,'2026-12-01T00:00:00Z',1,1,1,1)")
      .run(sha, pdf.length)
    db.exec("INSERT INTO settings VALUES('provider_device_id','device-marker'),('round_trip','preserved')")
    await writeFile(join(active, 'credentials.json'), 'credential-marker')
    const bundle = join(dir, 'backup')
    await createBackup(active, bundle, false)
    expect((await verifyBackup(bundle)).files.map(file => file.path)).toEqual(['xpaper.db'])
    expect((await readFile(join(bundle, 'xpaper.db'))).includes('device-marker')).toBe(false)
    await expect(restoreBackup(bundle, active, active)).rejects.toThrow()
    const output = join(dir, 'restored')
    await restoreBackup(bundle, output, active)
    const copy = database(output)
    try {
      expect(copy.prepare('SELECT value FROM settings WHERE key=?').get('round_trip')).toEqual({ value: 'preserved' })
      expect(copy.prepare('SELECT value FROM settings WHERE key=?').get('provider_device_id')).toBeUndefined()
      expect(copy.prepare('SELECT pdf_state,pdf_bytes,revealed_seq,read_seq FROM papers').get()).toEqual({
        pdf_state: 'dropped', pdf_bytes: 0, revealed_seq: 1, read_seq: 1,
      })
    } finally { copy.close() }
    const withPdfs = join(dir, 'backup-with-pdfs')
    await createBackup(active, withPdfs, true)
    expect((await verifyBackup(withPdfs)).files.map(file => file.path)).toEqual(['xpaper.db', 'pdfs/' + filename])
    const restoredWithPdfs = join(dir, 'restored-with-pdfs')
    await restoreBackup(withPdfs, restoredWithPdfs, active)
    expect(await readFile(join(restoredWithPdfs, 'pdfs', filename))).toEqual(pdf)
    await writeFile(join(withPdfs, 'pdfs', filename), 'altered PDF')
    await expect(verifyBackup(withPdfs)).rejects.toThrow('지문 불일치')
    await writeFile(join(bundle, 'xpaper.db'), 'damaged')
    await expect(verifyBackup(bundle)).rejects.toThrow('지문 불일치')
    expect(db.prepare('SELECT value FROM settings WHERE key=?').get('provider_device_id')).toEqual({ value: 'device-marker' })
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('downloads a verified backup archive and restores from it into a fresh library', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xpaper-archive-'))
  const active = join(dir, 'active')
  await mkdir(active)
  const db = database(active)
  const app = new Hono()
  app.onError((error, c) => error instanceof Fault ? c.json({ error: error.code }, { status: 400 }) : c.json({ error: 'internal' }, 500))
  const cleanup = backupRoutes(app, active)
  try {
    db.exec("INSERT INTO settings VALUES('provider_device_id','live-device-id'),('preserved','value')")
    await writeFile(join(active, 'credentials.json'), 'credential-value')
    const prepared = await app.request('/api/library-backup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ include_pdfs: false }),
    })
    expect(prepared.status).toBe(200)
    const { token } = await prepared.json()
    const download = await app.request('/api/library-backup/' + token)
    expect(download.status).toBe(200)
    const archive = await download.arrayBuffer()
    expect(archive.byteLength).toBe(Number(download.headers.get('content-length')))
    expect(Buffer.from(archive).includes('credential-value')).toBe(false)
    expect(Buffer.from(archive).includes('live-device-id')).toBe(false)
    const check = (body: ArrayBuffer, restore = false) => app.request('/api/library-backup/check' + (restore ? '?restore=true' : ''), {
      method: 'POST', headers: { 'content-type': 'application/x-tar' }, body,
    })
    const verified = await check(archive)
    expect(await verified.json()).toMatchObject({ files: 1, includes_pdfs: false, restored_path: null })
    const restored = await check(archive, true)
    expect(restored.status).toBe(200)
    const { restored_path } = await restored.json()
    expect(restored_path).not.toBe(active)
    const copy = database(restored_path)
    try { expect(copy.prepare("SELECT value FROM settings WHERE key='preserved'").pluck().get()).toBe('value') }
    finally { copy.close() }
    const invalidFile = pack()
    invalidFile.entry({ name: 'unexpected.json' }, '{}')
    invalidFile.finalize()
    const invalidChunks: Buffer[] = []
    for await (const chunk of invalidFile) invalidChunks.push(Buffer.from(chunk as Uint8Array))
    expect((await check(Uint8Array.from(Buffer.concat(invalidChunks)).buffer, true)).status).toBe(400)
    expect(db.prepare("SELECT value FROM settings WHERE key='provider_device_id'").pluck().get()).toBe('live-device-id')
  } finally {
    cleanup()
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 15_000)

test('rejects a structurally incomplete backup even when its SQLite version and file hash match', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xpaper-backup-schema-'))
  const active = join(dir, 'active')
  const bundle = join(dir, 'backup')
  const restored = join(dir, 'restored')
  try {
    await mkdir(active)
    database(active).close()
    await createBackup(active, bundle, false)
    const snapshot = join(bundle, 'xpaper.db')
    const incomplete = new Database(snapshot)
    try { incomplete.exec('DROP TABLE citation_reviews') } finally { incomplete.close() }
    const manifestPath = join(bundle, 'manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const bytes = await readFile(snapshot)
    manifest.files[0].bytes = bytes.length
    manifest.files[0].sha256 = createHash('sha256').update(bytes).digest('hex')
    await writeFile(manifestPath, JSON.stringify(manifest))
    await expect(verifyBackup(bundle)).rejects.toThrow('citation_reviews')
    await expect(restoreBackup(bundle, restored, active)).rejects.toThrow('citation_reviews')
    await expect(lstat(restored)).rejects.toMatchObject({ code: 'ENOENT' })
    const original = database(active)
    try { expect(original.prepare('SELECT count(*) FROM citation_reviews').pluck().get()).toBe(0) }
    finally { original.close() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('validates a version 5 archive and upgrades its separate restored copy before publishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xpaper-backup-legacy-'))
  const active = join(dir, 'active')
  const bundle = join(dir, 'backup')
  const restored = join(dir, 'restored')
  try {
    await mkdir(active)
    const legacy = new Database(join(active, 'xpaper.db'))
    try {
      migrateDatabase(legacy, 5)
      legacy.prepare("INSERT INTO papers(sha256,title,status,pdf_bytes,created_at) VALUES(?,'Methods','ready',0,?)")
        .run('a'.repeat(64), '2026-12-01T00:00:00Z')
    } finally { legacy.close() }
    await createBackup(active, bundle, false)
    expect((await verifyBackup(bundle)).database_version).toBe(5)
    await restoreBackup(bundle, restored, active)
    const copy = new Database(join(restored, 'xpaper.db'), { readonly: true, fileMustExist: true })
    try {
      expect(copy.pragma('user_version', { simple: true })).toBe(databaseVersion)
      expect(copy.prepare('SELECT title,citekey FROM papers').get()).toEqual({ title: 'Methods', citekey: 'xp-1' })
      expect(copy.prepare('SELECT count(*) FROM citation_reviews').pluck().get()).toBe(0)
    } finally { copy.close() }
    expect((await verifyBackup(bundle)).database_version).toBe(5)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
