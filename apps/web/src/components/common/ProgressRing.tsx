interface ProgressRingProps {
  value: number // 0..1
  size?: number
  strokeWidth?: number
  className?: string
  label?: string
}

export function ProgressRing({
  value,
  size = 44,
  strokeWidth = 3.5,
  className = '',
  label,
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  const r = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * r
  const offset = circumference * (1 - clamped)
  const pct = Math.round(clamped * 100)

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-label={label ?? `진행률 ${pct}%`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-zinc-200 dark:text-zinc-800"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={clamped >= 1 ? 'text-emerald-500 transition-all duration-300' : 'text-sky-500 transition-all duration-300'}
        />
      </svg>
      <span className="absolute text-[10px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">
        {pct}%
      </span>
    </div>
  )
}
