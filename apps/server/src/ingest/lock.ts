import { randomUUID } from 'node:crypto'
import { closeSync, linkSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export type LockMode = 'server' | 'embedded'

export type LockInfo = {
  pid: number
  port: number
  mode: LockMode
  instance_id: string
  data_dir: string
  started_at: string
}

export class DataDirLockError extends Error {
  constructor(readonly lockPath: string, readonly holder: LockInfo | null) {
    const detail = holder
      ? holder.mode === 'server'
        ? `PID ${holder.pid} (포트 ${holder.port})`
        : `PID ${holder.pid} (온보딩/CLI 작업 중)`
      : '다른 프로세스'
    super(`데이터 폴더가 이미 사용 중입니다: ${detail}`)
    this.name = 'DataDirLockError'
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function parseLockContent(raw: string): LockInfo | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LockInfo>
    if (
      typeof parsed.pid === 'number' &&
      typeof parsed.port === 'number' &&
      typeof parsed.started_at === 'string'
    ) {
      return {
        pid: parsed.pid,
        port: parsed.port,
        mode: parsed.mode === 'embedded' ? 'embedded' : 'server',
        instance_id: typeof parsed.instance_id === 'string' ? parsed.instance_id : '',
        data_dir: typeof parsed.data_dir === 'string' ? parsed.data_dir : '',
        started_at: parsed.started_at,
      }
    }
    return null
  } catch {
    return null
  }
}

export function inspectDataDirLock(root: string): { path: string; active: boolean; holder: LockInfo | null } {
  const path = join(resolve(root), '.xpaper.lock')
  try {
    const holder = parseLockContent(readFileSync(path, 'utf8'))
    if (!holder) return { path, active: false, holder: null }
    return { path, active: isProcessAlive(holder.pid), holder }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, active: false, holder: null }
    return { path, active: false, holder: null }
  }
}

export type DataDirLock = {
  path: string
  info: LockInfo
  release(): void
}

const inProcessLocks = new Set<string>()

export function acquireDataDirLock(root: string, port: number, mode: LockMode = 'server'): DataDirLock {
  const normalizedRoot = resolve(root)
  const lockPath = join(normalizedRoot, '.xpaper.lock')
  if (inProcessLocks.has(lockPath)) {
    throw new DataDirLockError(lockPath, inspectDataDirLock(normalizedRoot).holder)
  }

  const info: LockInfo = {
    pid: process.pid,
    port,
    mode,
    instance_id: randomUUID(),
    data_dir: normalizedRoot,
    started_at: new Date().toISOString(),
  }

  // Write the full JSON payload to a unique temp file first, then atomically hard-link it to `.xpaper.lock`.
  // This guarantees no other process can ever observe a half-written/empty lock file.
  const tempPath = join(normalizedRoot, `.xpaper.lock.${process.pid}.${info.instance_id}.tmp`)
  writeFileSync(tempPath, JSON.stringify(info, null, 2) + '\n', { flag: 'wx', mode: 0o600 })

  let acquired = false
  let holdFd: number | undefined
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(tempPath, lockPath)
        // Keep an open file descriptor on the lock file so Windows prevents concurrent unlink while alive.
        holdFd = openSync(lockPath, 'r')
        acquired = true
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EEXIST') throw error
        const current = inspectDataDirLock(normalizedRoot)
        if (current.active) {
          throw new DataDirLockError(lockPath, current.holder)
        }
        // Atomically move the stale lock aside before removing it so two reclaimers cannot delete a new owner's lock.
        const stalePath = join(normalizedRoot, `.xpaper.lock.stale.${process.pid}.${randomUUID()}`)
        try {
          renameSync(lockPath, stalePath)
          const movedHolder = parseLockContent(readFileSync(stalePath, 'utf8'))
          if (movedHolder && isProcessAlive(movedHolder.pid)) {
            // Unexpectedly live owner raced in: restore best-effort and fail.
            try { renameSync(stalePath, lockPath) } catch { /* ignore */ }
            throw new DataDirLockError(lockPath, movedHolder)
          }
          rmSync(stalePath, { force: true })
        } catch (reclaimError) {
          const rcode = (reclaimError as NodeJS.ErrnoException).code
          if (reclaimError instanceof DataDirLockError) throw reclaimError
          if (rcode === 'EBUSY' || rcode === 'EPERM' || rcode === 'EACCES') {
            throw new DataDirLockError(lockPath, inspectDataDirLock(normalizedRoot).holder)
          }
          // ENOENT means another process already reclaimed it; retry linkSync once.
        }
      }
    }
    if (!acquired) {
      throw new DataDirLockError(lockPath, inspectDataDirLock(normalizedRoot).holder)
    }
  } finally {
    rmSync(tempPath, { force: true })
  }

  inProcessLocks.add(lockPath)
  let released = false
  return {
    path: lockPath,
    info,
    release() {
      if (released) return
      released = true
      inProcessLocks.delete(lockPath)
      if (holdFd !== undefined) {
        try { closeSync(holdFd) } catch { /* ignore */ }
        holdFd = undefined
      }
      try {
        const current = inspectDataDirLock(normalizedRoot)
        if (!current.holder || current.holder.instance_id === info.instance_id) {
          rmSync(lockPath, { force: true })
        }
      } catch { /* ignore cleanup error on shutdown */ }
    },
  }
}
