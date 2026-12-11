/**
 * Bounded in-memory LRU cache that invokes `onEvict` whenever an entry is
 * evicted, overwritten with a different value, explicitly deleted, or cleared.
 */
export class MediaLruCache<V> {
  private readonly maxEntries: number
  private readonly onEvict?: (key: string, value: V) => void
  private readonly map = new Map<string, V>()

  constructor(maxEntries = 40, onEvict?: (key: string, value: V) => void) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('maxEntries must be a positive integer')
    }
    this.maxEntries = maxEntries
    this.onEvict = onEvict
  }

  get size(): number {
    return this.map.size
  }

  has(key: string): boolean {
    return this.map.has(key)
  }

  get(key: string): V | undefined {
    const value = this.map.get(key)
    if (value === undefined) return undefined
    // Promote to MRU position
    this.map.delete(key)
    this.map.set(key, value)
    return value
  }

  set(key: string, value: V): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!
      this.map.delete(key)
      if (prev !== value) {
        this.onEvict?.(key, prev)
      }
    }
    this.map.set(key, value)
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value
      if (oldestKey === undefined) break
      const oldestVal = this.map.get(oldestKey)!
      this.map.delete(oldestKey)
      this.onEvict?.(oldestKey, oldestVal)
    }
  }

  delete(key: string): boolean {
    const existing = this.map.get(key)
    if (existing === undefined) return false
    this.map.delete(key)
    this.onEvict?.(key, existing)
    return true
  }

  deleteByPrefix(prefix: string): number {
    let removed = 0
    for (const [key, value] of Array.from(this.map.entries())) {
      if (key.startsWith(prefix)) {
        this.map.delete(key)
        this.onEvict?.(key, value)
        removed += 1
      }
    }
    return removed
  }

  clear(): void {
    for (const [key, value] of Array.from(this.map.entries())) {
      this.map.delete(key)
      this.onEvict?.(key, value)
    }
  }

  keys(): string[] {
    return Array.from(this.map.keys())
  }
}
