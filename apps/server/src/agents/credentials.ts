import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AuthOperationOptions, Credential, CredentialStore } from '@earendil-works/pi-ai'

export class FileCredentials implements CredentialStore {
  private readonly path: string
  private entries: Map<string, Credential>
  private writes: Promise<unknown> = Promise.resolve()

  constructor(root: string) {
    this.path = join(root, 'credentials.json')
    try {
      this.entries = new Map(Object.entries(JSON.parse(readFileSync(this.path, 'utf8'))))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.entries = new Map()
    }
  }

  async read(id: string, options?: AuthOperationOptions) {
    options?.signal?.throwIfAborted()
    return structuredClone(this.entries.get(id))
  }

  hasKey(id: string) {
    const entry = this.entries.get(id)
    return entry?.type === 'api_key' && Boolean(entry.key)
  }

  async list(options?: AuthOperationOptions) {
    options?.signal?.throwIfAborted()
    return Array.from(this.entries, ([providerId, { type }]) => ({ providerId, type }))
  }

  private serialize<T>(fn: () => Promise<T>) {
    const result = this.writes.then(fn)
    this.writes = result.catch(() => {})
    return result
  }

  private async save(entries: Map<string, Credential>, signal?: AbortSignal) {
    const temporary = this.path + '.' + randomUUID()
    try {
      await writeFile(temporary, JSON.stringify(Object.fromEntries(entries), null, 2), { flag: 'wx', mode: 0o600 })
      signal?.throwIfAborted()
      await rename(temporary, this.path)
      this.entries = entries
    } finally {
      await rm(temporary, { force: true })
    }
  }

  modify(id: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>, options?: AuthOperationOptions) {
    return this.serialize(async () => {
      const current = await this.read(id, options)
      const next = await fn(current)
      if (next === undefined) return current
      await this.save(new Map(this.entries).set(id, structuredClone(next)), options?.signal)
      return next
    })
  }

  delete(id: string, options?: AuthOperationOptions) {
    return this.serialize(async () => {
      options?.signal?.throwIfAborted()
      const entries = new Map(this.entries)
      if (entries.delete(id)) await this.save(entries, options?.signal)
    })
  }
}
