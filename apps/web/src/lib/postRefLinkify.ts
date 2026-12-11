import type { PhrasingContent, Root, RootContent } from 'mdast'
import { postReferences } from '@xpaper/shared'

export const XPAPER_SEQ_PREFIX = 'xpaper-seq:'

export function parseXPaperSeqHref(href: string | undefined): number | null {
  if (!href || !href.startsWith(XPAPER_SEQ_PREFIX)) return null
  const numStr = href.slice(XPAPER_SEQ_PREFIX.length)
  if (!/^\d+$/.test(numStr)) return null
  const seq = Number(numStr)
  return Number.isSafeInteger(seq) && seq >= 1 ? seq : null
}

function splitProtectedSegments(
  input: string,
  pattern: RegExp,
  transformPlain: (chunk: string) => string,
): string {
  let out = ''
  let lastIndex = 0
  for (const match of input.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      out += transformPlain(input.slice(lastIndex, idx))
    }
    out += match[0]
    lastIndex = idx + match[0].length
  }
  if (lastIndex < input.length) {
    out += transformPlain(input.slice(lastIndex))
  }
  return out
}

// Matches fenced code blocks (``` or ~~~) or inline code spans (`...`)
const CODE_ONLY_PATTERN = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)|`[^`\n]+`/g

/**
 * Normalizes LaTeX delimiters outside code blocks/spans so local LLMs outputting
 * `\[...\]`, `\(...\)`, or single-line `$$...$$` render cleanly via remark-math + KaTeX.
 */
export function normalizeLatexDelimiters(markdown: string): string {
  if (!markdown) return markdown
  return splitProtectedSegments(markdown, CODE_ONLY_PATTERN, chunk => {
    // \[ ... \] -> display math block with surrounding blank lines
    let s = chunk.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => {
      return `\n\n$$\n${inner.trim()}\n$$\n\n`
    })
    // \( ... \) -> inline math
    s = s.replace(/\\\((.+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
    // Standalone single-line $$...$$ (no blank lines around it) -> promote to display block
    s = s.replace(/(^|\n)[ \t]*\$\$([^\n$]+?)\$\$[ \t]*(?=\n|$)/g, (_m, lead: string, inner: string) => {
      return `${lead}\n$$\n${inner.trim()}\n$$\n`
    })
    return s
  })
}

function splitReferences(text: string): PhrasingContent[] {
  const nodes: PhrasingContent[] = []
  let cursor = 0
  for (const { seq, start, label } of postReferences(text)) {
    if (start > cursor) nodes.push({ type: 'text', value: text.slice(cursor, start) })
    nodes.push({ type: 'link', url: XPAPER_SEQ_PREFIX + seq, children: [{ type: 'text', value: label }] })
    cursor = start + label.length
  }
  if (cursor < text.length) nodes.push({ type: 'text', value: text.slice(cursor) })
  return nodes
}

// Run after Markdown parsing so even unfinished streaming fences, reference-style
// links, and nested headings retain their original Markdown semantics.
export function remarkPostRefs() {
  function visit(node: Root | RootContent): void {
    if (node.type === 'link' || node.type === 'linkReference' || node.type === 'heading') return
    if (!('children' in node)) return
    node.children.forEach(visit)
    if (node.type === 'paragraph' || node.type === 'strong' || node.type === 'emphasis') {
      node.children = node.children.flatMap(child =>
        child.type === 'text' && child.value.includes('#') ? splitReferences(child.value) : [child],
      )
    }
  }
  return visit
}
