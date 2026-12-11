import { Modal } from '../common/Modal'
import { Link } from 'react-router-dom'
import { useMemo, useState } from 'react'
import type { Paper, Section } from '@xpaper/shared'
import { Check, Eye, EyeOff, Sparkles, X } from 'lucide-react'
import { filterOutlineSections } from '../../lib/timelineNoise'

interface OutlineDrawerProps {
  open: boolean
  paper: Paper
  sections: Section[]
  onSelectSeq: (seq: number) => void
  onRequestSectionThread?: (sectionId: number) => void
  onClose: () => void
}

export function OutlineDrawer({
  open,
  paper,
  sections,
  onSelectSeq,
  onRequestSectionThread,
  onClose,
}: OutlineDrawerProps) {
  const [showRaw, setShowRaw] = useState(false)
  const filtered = useMemo(() => filterOutlineSections(sections), [sections])

  if (!open) return null

  const visibleSections = showRaw ? sections : filtered.sections

  return (
    <Modal label="목차" className="flex justify-end bg-black/50 text-inherit" onClose={onClose}>
      <div
        className="flex h-full w-full max-w-sm flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div>
            <h2 className="text-sm font-bold">목차</h2>
            <Link to={`/papers/${paper.id}/references`} className="text-xs font-medium text-sky-600">참고문헌 · 읽을 목록</Link>
            <Link to={`/papers/${paper.id}/brief`} className="ml-3 text-xs font-medium text-sky-600">논문 둘러보기</Link>
            <p className="text-xs text-zinc-500">
              열림 #{paper.revealed_seq} / 읽음 #{paper.read_seq} / 전체 {paper.post_count}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="목차 닫기"
            className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-3">
          {visibleSections.map(sec => {
            const revealed = sec.first_seq <= paper.revealed_seq
            const done = sec.last_seq <= paper.read_seq
            return (
              <div
                key={sec.id}
                className="flex items-center gap-1 rounded-xl pr-1 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectSeq(sec.first_seq)
                    onClose()
                  }}
                  style={{ paddingLeft: `${Math.min(sec.level - 1, 3) * 12 + 12}px` }}
                  className={`flex min-w-0 flex-1 items-center justify-between gap-2 py-2 pr-1 text-left text-sm ${
                    revealed ? '' : 'text-sky-700 dark:text-sky-400'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {done ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : !revealed ? (
                      <Eye className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-sky-500" />
                    )}
                    <span className="truncate font-medium">{sec.title}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                    #{sec.first_seq}–{sec.last_seq}
                    {!revealed && ' (미리보기)'}
                  </span>
                </button>

                {onRequestSectionThread && (
                  <button
                    type="button"
                    title="이 섹션 요약 스레드 요청"
                    onClick={() => {
                      onClose()
                      onRequestSectionThread(sec.id)
                    }}
                    className="shrink-0 rounded-full p-1.5 text-violet-500 hover:bg-violet-500/15"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {filtered.hiddenCount > 0 && (
          <div className="flex items-center justify-between border-t border-zinc-200 px-4 py-2.5 text-[11px] text-zinc-500 dark:border-zinc-800">
            <span>측정값·조각 항목 {filtered.hiddenCount}개 병합됨</span>
            <button
              type="button"
              onClick={() => setShowRaw(v => !v)}
              className="inline-flex items-center gap-1 font-semibold text-sky-600 hover:underline dark:text-sky-400"
            >
              {showRaw ? (
                <>
                  <EyeOff className="h-3 w-3" />
                  정리 보기
                </>
              ) : (
                <>
                  <Eye className="h-3 w-3" />
                  원본 모두 보기
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
