import { Sparkles, Loader2 } from 'lucide-react'

interface RevealButtonProps {
  remaining: number
  batchSize: number
  nextPreview?: { section_title: string; figures: number; equations: number } | null
  isPending: boolean
  sessionBatchesOpened: number
  onReveal: () => void
}

export function RevealButton({
  remaining,
  batchSize,
  nextPreview,
  isPending,
  sessionBatchesOpened,
  onReveal,
}: RevealButtonProps) {
  if (remaining <= 0) return null
  const nextCount = Math.min(batchSize, remaining)

  return (
    <div className="border-b border-zinc-200/80 bg-zinc-50/70 px-4 py-3 dark:border-zinc-800/80 dark:bg-zinc-950/70">
      <button
        type="button"
        disabled={isPending}
        onClick={onReveal}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-sky-500 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-sky-600 active:scale-[0.99] disabled:opacity-60"
      >
        {isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4" />
        )}
        <span>+{nextCount} · 게시물 {nextCount}개 더 보기</span>
        <span className="rounded-full bg-white/20 px-2 py-0.5 font-mono text-[11px]">
          남은 {remaining}개
        </span>
      </button>

      {nextPreview && (
        <p className="mt-1.5 text-center text-xs text-zinc-500 dark:text-zinc-400">
          다음: <span className="font-medium text-zinc-700 dark:text-zinc-300">{nextPreview.section_title}</span>
          {nextPreview.figures > 0 && ` · 그림/표 ${nextPreview.figures}`}
          {nextPreview.equations > 0 && ` · 수식 ${nextPreview.equations}`}
        </p>
      )}

      {sessionBatchesOpened >= 5 && (
        <p className="mt-1.5 text-center text-[11px] text-zinc-400">
          이번 세션에서 {sessionBatchesOpened}개 묶음을 열었어요. 잠깐 쉬어가도 괜찮아요.
        </p>
      )}
    </div>
  )
}
