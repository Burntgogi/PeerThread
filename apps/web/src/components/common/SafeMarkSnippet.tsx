import { parseSafeMarkSnippet } from '../../lib/safeMark'

interface SafeMarkSnippetProps {
  snippet: string
  className?: string
}

export function SafeMarkSnippet({ snippet, className = '' }: SafeMarkSnippetProps) {
  const segments = parseSafeMarkSnippet(snippet)
  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.marked ? (
          <mark
            key={idx}
            className="rounded bg-amber-200/80 px-0.5 text-zinc-950 dark:bg-amber-500/30 dark:text-amber-100"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </span>
  )
}
