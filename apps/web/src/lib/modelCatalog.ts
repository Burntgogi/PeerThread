import type { ProviderModelItem } from './api'

export interface ModelGroup {
  id: string
  label: string
  models: ProviderModelItem[]
}

export interface SplitModelId {
  prefix: string | null
  stem: string
}

/**
 * Splits a long namespaced model ID (e.g. "local1/qwen-2.5-32b-instruct")
 * into its namespace prefix ("local1") and model stem ("qwen-2.5-32b-instruct").
 */
export function splitModelId(id: string): SplitModelId {
  const slashIdx = id.indexOf('/')
  if (slashIdx > 0 && slashIdx < id.length - 1) {
    return { prefix: id.slice(0, slashIdx), stem: id.slice(slashIdx + 1) }
  }
  return { prefix: null, stem: id }
}

/**
 * Infers a readable group key for a model in large catalogs (30+ models),
 * prioritizing explicit ID namespace (`local1/`, `local2/`, `openai/`),
 * then display-name prefix (`Vibe · ...`), then model family prefix (`gpt`, `claude`, `gemini`, etc.).
 */
export function inferModelGroup(model: Pick<ProviderModelItem, 'id' | 'name'>): string {
  const { prefix } = splitModelId(model.id)
  if (prefix) return prefix

  if (model.name && model.name.includes(' · ')) {
    const namePrefix = model.name.split(' · ')[0]?.trim()
    if (namePrefix && namePrefix.length <= 24) return namePrefix
  }

  const lower = model.id.toLowerCase()
  const familyMatch = lower.match(/^(gpt|o[134]|codex|claude|gemini|deepseek|qwen|llama|mistral|gemma|grok|glm|zai|kimi|minimax|yi|phi|command|sonar)(?:[-_.]|$)/)
  if (familyMatch) {
    return familyMatch[1]
  }

  return '기타'
}

/**
 * Multi-token case-insensitive filter across model id, display name, and group label.
 * e.g. query "local1 32b instruct" matches "local1/qwen-2.5-32b-instruct".
 */
export function filterModelsByQuery(models: ProviderModelItem[], query: string): ProviderModelItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  if (tokens.length === 0) return models

  return models.filter(m => {
    const haystack = `${m.id} ${m.name} ${inferModelGroup(m)}`.toLowerCase()
    return tokens.every(tok => haystack.includes(tok))
  })
}

/**
 * Groups models by inferred group, preserving insertion order of groups while
 * merging singletons into '기타' only if there are many tiny non-namespaced groups.
 */
export function groupProviderModels(models: ProviderModelItem[]): ModelGroup[] {
  const buckets = new Map<string, ProviderModelItem[]>()
  const namespacedGroups = new Set<string>()

  for (const model of models) {
    const key = inferModelGroup(model)
    if (splitModelId(model.id).prefix === key) {
      namespacedGroups.add(key)
    }
    const list = buckets.get(key) ?? []
    list.push(model)
    buckets.set(key, list)
  }

  // Merge non-namespaced singletons into '기타' if there are too many small groups
  if (buckets.size > 6) {
    for (const [key, list] of Array.from(buckets.entries())) {
      if (key !== '기타' && list.length === 1 && !namespacedGroups.has(key)) {
        buckets.delete(key)
        const other = buckets.get('기타') ?? []
        other.push(list[0])
        buckets.set('기타', other)
      }
    }
  }

  const groups: ModelGroup[] = []
  let otherGroup: ModelGroup | null = null

  for (const [key, list] of buckets.entries()) {
    const entry: ModelGroup = { id: key, label: key, models: list }
    if (key === '기타') {
      otherGroup = entry
    } else {
      groups.push(entry)
    }
  }

  if (otherGroup) groups.push(otherGroup)
  return groups
}
