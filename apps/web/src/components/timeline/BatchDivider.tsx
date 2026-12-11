interface BatchDividerProps {
  firstSeq: number
  lastSeq: number
  showReflectionCue?: boolean
}

export function BatchDivider({ firstSeq, lastSeq, showReflectionCue = false }: BatchDividerProps) {
  return (
    <div className="border-b border-zinc-200/80 bg-zinc-50/80 px-4 py-3 text-center dark:border-zinc-800/80 dark:bg-zinc-950/60">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
        <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
          여기까지 읽었어요 · #{firstSeq}–#{lastSeq}
        </span>
        <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
      </div>
      {showReflectionCue && (
        <p className="mt-1 text-[11px] text-zinc-400">
          기억해 두고 싶은 구절이 있었나요? 하트를 눌러 모아둘 수 있어요.
        </p>
      )}
    </div>
  )
}
