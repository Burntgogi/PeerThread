import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { databaseVersion, migrateDatabase } from './store.ts'
import { excerptSelect, notesSql } from './excerpts.ts'

const hash = z.string().regex(/^[a-f0-9]{64}$/u)
export const backupFilePattern = /^(?:xpaper\.db|pdfs\/[a-f0-9]{64}\.pdf)$/u
const manifestSchema = z.strictObject({
  format: z.literal('xpaper-backup-1'),
  created_at: z.iso.datetime(),
  database_version: z.number().int().min(5).max(databaseVersion),
  files: z.array(z.strictObject({
    path: z.string().regex(backupFilePattern),
    sha256: hash,
    bytes: z.number().int().nonnegative(),
  })).min(1),
})

type SchemaObject = { name: string; type: string; tbl_name: string }
const schemaObjects = "SELECT name,type,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'"

function validateLibrarySchema(db: Database.Database, version: number) {
  const reference = new Database(':memory:')
  try {
    migrateDatabase(reference, version)
    const objects = new Map((db.prepare(schemaObjects).all() as SchemaObject[]).map(item => [item.name, item]))
    const columns = 'SELECT name FROM pragma_table_xinfo(?)'
    const actualColumns = db.prepare(columns).pluck()
    const requiredColumns = reference.prepare(columns).pluck()
    for (const expected of reference.prepare(schemaObjects).all() as SchemaObject[]) {
      const actual = objects.get(expected.name)
      if (actual?.type !== expected.type || actual.tbl_name !== expected.tbl_name)
        throw new Error('서재 스키마가 일치하지 않습니다: ' + expected.name)
      if (expected.type === 'table' || expected.type === 'view') {
        const names = new Set(actualColumns.all(expected.name))
        if (requiredColumns.all(expected.name).some(name => !names.has(name)))
          throw new Error('서재 스키마가 일치하지 않습니다: ' + expected.name)
      }
    }
    db.prepare("SELECT rowid FROM posts_fts WHERE posts_fts MATCH 'xpaper' LIMIT 1").get()
    if (version === databaseVersion) db.prepare(excerptSelect(notesSql) + ' LIMIT 1').get()
  } finally { reference.close() }
}

async function inspectFile(root: string, path: string) {
  const fullPath = join(root, path)
  const stat = await lstat(fullPath)
  if (!stat.isFile() || await realpath(fullPath) !== fullPath) throw new Error('허용되지 않은 파일 경로: ' + path)
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(fullPath)) digest.update(chunk)
  return { path, bytes: stat.size, sha256: digest.digest('hex') }
}

const nested = (parent: string, child: string) => {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

async function stage(source: string, target: string, protect: string, work: (dir: string) => Promise<void>) {
  const path = resolve(target)
  const output = join(await realpath(dirname(path)), basename(path))
  if ([source, protect].some(root => nested(root, output) || nested(output, root))) throw new Error('서재와 겹치지 않는 새 폴더를 지정하세요.')
  const exists = await lstat(output).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (exists) throw new Error('대상 폴더는 새 이름이어야 합니다.')
  const temp = await mkdtemp(join(dirname(output), '.xpaper-'))
  try {
    await work(temp)
    await rename(temp, output)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function verifyBackup(directory: string) {
  const root = await realpath(directory)
  const file = join(root, 'manifest.json')
  const metadata = await lstat(file)
  if (!metadata.isFile() || metadata.size > 20 * 1024 * 1024) throw new Error('백업 목록이 올바르지 않습니다.')
  const manifest = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  const paths = new Set(manifest.files.map(entry => entry.path))
  const files = await readdir(root)
  const pdfDir = join(root, 'pdfs')
  let pdfs: string[] = []
  if (files.includes('pdfs')) {
    if (!(await lstat(pdfDir)).isDirectory() || await realpath(pdfDir) !== pdfDir)
      throw new Error('허용되지 않은 PDF 폴더입니다.')
    pdfs = await readdir(pdfDir)
  }
  if (paths.size !== manifest.files.length || !paths.has('xpaper.db') ||
    files.some(name => !['manifest.json', 'xpaper.db', 'pdfs'].includes(name)) ||
    pdfs.length !== paths.size - 1 || pdfs.some(name => !paths.has('pdfs/' + name)))
    throw new Error('백업 파일 목록이 일치하지 않습니다.')
  for (const expected of manifest.files) {
    const actual = await inspectFile(root, expected.path)
    if (actual.sha256 !== expected.sha256 || actual.bytes !== expected.bytes ||
      (expected.path.startsWith('pdfs/') && expected.path !== 'pdfs/' + actual.sha256 + '.pdf'))
      throw new Error('파일 지문 불일치: ' + expected.path)
  }
  const db = new Database(join(root, 'xpaper.db'), { readonly: true, fileMustExist: true })
  try {
    if (db.pragma('user_version', { simple: true }) !== manifest.database_version ||
      db.pragma('integrity_check', { simple: true }) !== 'ok' || (db.pragma('foreign_key_check') as unknown[]).length ||
      db.prepare("SELECT 1 FROM settings WHERE key='provider_device_id'").get())
      throw new Error('SQLite 무결성 검사에 실패했습니다.')
    validateLibrarySchema(db, manifest.database_version)
    const kept = db.prepare("SELECT sha256 FROM papers WHERE pdf_state='kept'").all() as { sha256: string }[]
    if (kept.length !== pdfs.length || kept.some(paper => !paths.has('pdfs/' + paper.sha256 + '.pdf')))
      throw new Error('백업의 PDF 참조가 일치하지 않습니다.')
  } finally { db.close() }
  return manifest
}

export async function createBackup(data: string, output: string, includePdfs: boolean) {
  const root = await realpath(data)
  await stage(root, output, root, async temp => {
    const dbPath = join(root, 'xpaper.db')
    if (await realpath(dbPath) !== dbPath) throw new Error('서재 파일 경로가 올바르지 않습니다.')
    const source = new Database(dbPath, { readonly: true, fileMustExist: true })
    const snapshot = join(temp, 'xpaper.db')
    try { await source.backup(snapshot) } finally { source.close() }
    const db = new Database(snapshot)
    const pdfs: string[] = []
    let version: unknown
    try {
      if (db.prepare("SELECT 1 FROM papers WHERE status='ingesting'").get() ||
        db.prepare("SELECT 1 FROM agent_jobs WHERE status IN ('queued','running')").get())
        throw new Error('논문 분석과 AI 작업을 마친 뒤 다시 백업하세요.')
      version = db.pragma('user_version', { simple: true })
      db.pragma('journal_mode = DELETE')
      db.exec("DELETE FROM settings WHERE key='provider_device_id'")
      if (includePdfs) {
        const papers = db.prepare("SELECT sha256 FROM papers WHERE pdf_state='kept'").all() as { sha256: string }[]
        for (const paper of papers) pdfs.push('pdfs/' + hash.parse(paper.sha256) + '.pdf')
      } else db.exec("UPDATE papers SET pdf_state='dropped',pdf_bytes=0 WHERE pdf_state='kept'")
      db.exec("INSERT INTO posts_fts(posts_fts,rank) VALUES('integrity-check',1)")
      db.exec('VACUUM')
    } finally { db.close() }
    if (pdfs.length) await mkdir(join(temp, 'pdfs'))
    for (const path of pdfs) {
      const fullPath = join(root, path)
      if (!(await lstat(fullPath)).isFile() || await realpath(fullPath) !== fullPath) throw new Error('PDF 원본을 읽을 수 없습니다.')
      await copyFile(fullPath, join(temp, path))
    }
    const files = []
    for (const path of ['xpaper.db', ...pdfs]) files.push(await inspectFile(temp, path))
    await writeFile(join(temp, 'manifest.json'), JSON.stringify({
      format: 'xpaper-backup-1', created_at: new Date().toISOString(), database_version: version, files,
    }, null, 2))
    await verifyBackup(temp)
  })
}

export async function restoreBackup(directory: string, output: string, activeData: string) {
  const root = await realpath(directory)
  const active = await realpath(activeData).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return resolve(activeData)
  })
  const manifest = await verifyBackup(root)
  await stage(root, output, active, async temp => {
    if (manifest.files.length > 1) await mkdir(join(temp, 'pdfs'))
    for (const file of [...manifest.files.map(entry => entry.path), 'manifest.json']) await copyFile(join(root, file), join(temp, file))
    await verifyBackup(temp)
    const db = new Database(join(temp, 'xpaper.db'), { fileMustExist: true })
    try {
      db.pragma('foreign_keys = ON')
      migrateDatabase(db)
      validateLibrarySchema(db, databaseVersion)
      db.exec("INSERT INTO posts_fts(posts_fts,rank) VALUES('integrity-check',1)")
    } finally { db.close() }
    await rm(join(temp, 'manifest.json'))
  })
  return manifest
}
