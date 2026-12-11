import type { NoteEntry } from '@xpaper/shared'
import { api } from './api'

export async function selectedExcerpts(keys: string[], context: boolean) {
  return (await loadExcerpts(keys, context, false)).items
}

export async function loadExcerpts(keys: string[], context: boolean, allowMissing: boolean) {
  const entries: NoteEntry[] = []
  const missing: string[] = []
  for (let start = 0; start < keys.length; start += 100) {
    const { data } = await api.request('selectedExcerpts', {
      body: { keys: keys.slice(start, start + 100), include_context: context, allow_missing: allowMissing },
    })
    entries.push(...data.items)
    missing.push(...(data.missing_keys ?? []))
  }
  return { items: entries, missing }
}
