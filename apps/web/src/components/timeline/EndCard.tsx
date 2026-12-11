import { Link } from 'react-router-dom'
import { BookOpen, CheckCircle2, Heart, RotateCcw } from 'lucide-react'
import type { Paper } from '@xpaper/shared'

interface EndCardProps {
  paper: Paper
  isPending: boolean
  onToggleComplete: () => void
}

export function EndCard({ paper, isPending, onToggleComplete }: EndCardProps) {
  const isFinished = paper.finished_at !== null

  return (
    <div className="border-b border-zinc-200/80 bg-gradient-to-b from-sky-50/60 to-transparent px-6 py-8 text-center dark:border-zinc-800/80 dark:from-sky-950/20">
      <div className={`mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full ${isFinished ? 'bg-emerald-500/15 text-emerald-600' : 'bg-sky-500/15 text-sky-600'}`}>
        {isFinished ? <CheckCircle2 className="h-6 w-6" /> : <BookOpen className="h-6 w-6" />}
      </div>
      <h3 className="text-base font-bold text-zinc-950 dark:text-white">
        {isFinished ? '읽기 완료' : paper.read_seq < paper.post_count ? '모든 묶음을 열었습니다' : '마지막 게시물까지 읽었습니다'}
      </h3>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        읽음 {paper.read_seq}/{paper.post_count} ({Math.round(paper.read_seq * 100 / paper.post_count)}%) · 좋아요 {paper.like_count}개
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
        {paper.resume && <Link className="rounded-full border border-sky-300 px-4 py-2 text-sm" to={`/papers/${paper.id}?resume=1&seq=${paper.resume.seq}`}>읽던 곳(#{paper.resume.seq})으로 이동</Link>}
        <button
          type="button"
          disabled={isPending}
          onClick={onToggleComplete}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
            isFinished
              ? 'border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
              : 'bg-emerald-600 text-white hover:bg-emerald-700'
          }`}
        >
          {isFinished ? (
            <>
              <RotateCcw className="h-4 w-4" />
              완료 해제
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" />
              읽기 완료로 표시
            </>
          )}
        </button>

        <Link
          to={`/notes?paper_id=${paper.id}&include_likes=true`}
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <Heart className="h-4 w-4 text-rose-500" />
          좋아요·메모 내보내기
        </Link>
      </div>
    </div>
  )
}
