import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Heart,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import type { Paper } from '@xpaper/shared'
import { api, formatApiError } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { formatRelativeTime, ingestStageLabel, paperInitial } from '../lib/format'
import { useStreamStore } from '../lib/streamStore'
import { ProgressRing } from '../components/common/ProgressRing'
import { EmptyState } from '../components/common/EmptyState'
import { UploadDropzone } from '../components/library/UploadDropzone'
import { OnboardingCard } from '../components/onboarding/OnboardingCard'
import { useI18n } from '../lib/i18n'

function PaperHomeCard({ paper }: { paper: Paper }) {
  const { t } = useI18n()
  const ingest = useStreamStore(s => s.ingest[paper.id])
  const progress = paper.post_count > 0 ? paper.read_seq / paper.post_count : 0
  const unrevealed = Math.max(0, paper.post_count - paper.revealed_seq)
  const unreadRevealed = Math.max(0, paper.revealed_seq - paper.read_seq)
  const newPostsCount = unrevealed > 0 ? unrevealed : unreadRevealed

  return (
    <Link
      to={paper.resume ? `/papers/${paper.id}?resume=1&seq=${paper.resume.seq}` : `/papers/${paper.id}`}
      className="flex items-start gap-3.5 border-b border-zinc-200/80 px-4 py-3.5 transition-colors hover:bg-zinc-50 dark:border-zinc-800/80 dark:hover:bg-zinc-950"
    >
      {paper.status === 'ready' ? (
        <ProgressRing value={progress} size={46} />
      ) : paper.status === 'ingesting' ? (
        <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-sky-500/10 text-sky-500">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : (
        <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-rose-500/10 text-rose-500">
          <AlertTriangle className="h-5 w-5" />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-zinc-950 dark:text-zinc-50">
            {paper.title}
          </h3>
          {paper.finished_at && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3 w-3" />
              {t('common.done')}
            </span>
          )}
        </div>

        {paper.authors.length > 0 && (
          <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            {paper.authors.slice(0, 3).join(', ')}
            {paper.authors.length > 3 ? t('home.authorsMore', { count: paper.authors.length - 3 }) : ''}
            {paper.year ? ` · ${paper.year}` : ''}
          </p>
        )}

        {paper.status === 'ingesting' ? (
          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-xs text-sky-600 dark:text-sky-400">
              <span>{ingest ? ingestStageLabel(ingest.stage) : t('home.ingestPreparing')}</span>
              <span className="font-mono">{Math.round((ingest?.progress ?? 0.05) * 100)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-sky-500 transition-all duration-300"
                style={{ width: `${Math.max(6, Math.round((ingest?.progress ?? 0.05) * 100))}%` }}
              />
            </div>
          </div>
        ) : paper.status === 'failed' ? (
          <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
            {t('home.ingestFailed', { reason: paper.error ?? paper.error_code ?? '?' })}
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {newPostsCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 font-semibold text-sky-600 dark:text-sky-400">
                <Sparkles className="h-3 w-3" />
                {t('home.newPosts', { count: newPostsCount })}
              </span>
            ) : (
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                {t('home.allCaughtUp')}
              </span>
            )}
            <span className="font-mono text-zinc-500">
              {paper.read_seq}/{paper.post_count}
            </span>
            {paper.like_count > 0 && (
              <span className="inline-flex items-center gap-0.5 text-rose-500">
                <Heart className="h-3 w-3 fill-rose-500" />
                {paper.like_count}
              </span>
            )}
            <span className="text-zinc-400">
              · {formatRelativeTime(paper.last_opened_at ?? paper.created_at)}
            </span>
          </div>
        )}
      </div>
    </Link>
  )
}

export function HomePage() {
  const { t } = useI18n()
  const { data: papersData, isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.papers({ sort: 'recent', limit: '30' }),
    queryFn: async () =>
      (await api.request('listPapers', { query: { sort: 'recent', limit: '30' } })).data,
  })

  const { data: lastReading } = useQuery({
    queryKey: queryKeys.papers({ state: 'reading', status: 'ready', sort: 'recent', limit: '1' }),
    queryFn: async () => (await api.request('listPapers', {
      query: { state: 'reading', status: 'ready', sort: 'recent', limit: '1' },
    })).data,
  })

  const { data: today } = useQuery({
    queryKey: queryKeys.today(),
    queryFn: async () => (await api.request('today')).data,
  })

  const papers = papersData?.items ?? []
  const ingestingPapers = papers.filter(p => p.status === 'ingesting')
  const readingPapers = papers.filter(
    p => p.status === 'ready' && p.finished_at === null && (p.read_seq > 0 || p.revealed_seq > 0),
  )
  const resumePaper = lastReading?.items[0] ?? readingPapers[0]
  const recentPapers = papers.filter(
    p => !ingestingPapers.includes(p) && !readingPapers.includes(p),
  )

  return (
    <div>
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/85 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-black/85">
        <h1 className="text-lg font-extrabold tracking-tight">{t('home.title')}</h1>
      </header>

      <OnboardingCard firstPaperId={papers.find(p => p.status === 'ready')?.id} />

      {isError && (
        <section className="border-b border-rose-200 bg-rose-50/70 px-4 py-3.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
              <span>{formatApiError(error, t('home.loadError'))}</span>
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 font-bold text-white hover:bg-rose-700"
            >
              <RefreshCw className="h-3 w-3" />
              {t('common.retry')}
            </button>
          </div>
        </section>
      )}

      {resumePaper?.resume && (
        <section className="border-b border-zinc-200 px-4 py-4 dark:border-zinc-800">
          <Link to={`/papers/${resumePaper.id}?resume=1&seq=${resumePaper.resume.seq}`}
            className="block rounded-xl bg-sky-50 px-4 py-3 dark:bg-sky-950">
            <span className="text-sm font-bold text-sky-700 dark:text-sky-300">{t('home.resume', { seq: resumePaper.resume.seq })}</span>
            <h2 className="mt-1 font-bold">{resumePaper.title}</h2>
            <p className="text-xs text-zinc-500">{resumePaper.resume.section_title}{resumePaper.resume.page && ` · ${t('home.pdfPage', { page: resumePaper.resume.page })}`}</p>
            <p className="mt-1 line-clamp-2 text-sm">{resumePaper.resume.excerpt}</p>
            <p className="mt-2 text-xs text-zinc-500">{t('home.progress', { read: resumePaper.read_seq, total: resumePaper.post_count, pct: Math.round(resumePaper.read_seq * 100 / resumePaper.post_count), revealed: resumePaper.revealed_seq })}</p>
          </Link>
        </section>
      )}

      {/* Upload Dropzone */}
      <section className="border-b border-zinc-200/80 p-4 dark:border-zinc-800/80">
        <UploadDropzone />
      </section>

      {/* Compact Today card visible when right panel is hidden (<1000px) */}
      <section className="border-b border-zinc-200/80 p-4 dark:border-zinc-800/80 min-[1000px]:hidden">
        <div className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
          <div>
            <p className="text-xs font-bold text-zinc-500">{t('panel.today')} ({today?.day ?? ''})</p>
            <div className="mt-1 flex items-center gap-4 text-sm font-bold">
              <span className="inline-flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-sky-500" />
                {t('panel.batchesOpened')} {today?.batches ?? 0}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Heart className="h-4 w-4 text-rose-500" />
                {t('panel.likes')} {today?.likes ?? 0}
              </span>
            </div>
          </div>
          <Link
            to="/likes"
            className="rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
          >
            {t('home.viewLikes')}
          </Link>
        </div>
      </section>

      {/* Ingesting papers */}
      {ingestingPapers.length > 0 && (
        <section>
          <div className="border-b border-zinc-200/80 bg-sky-50/40 px-4 py-2 text-xs font-bold text-sky-700 dark:border-zinc-800/80 dark:bg-sky-950/20 dark:text-sky-300">
            {t('home.ingesting', { count: ingestingPapers.length })}
          </div>
          {ingestingPapers.map(paper => (
            <PaperHomeCard key={paper.id} paper={paper} />
          ))}
        </section>
      )}

      {/* Reading papers */}
      {readingPapers.length > 0 && (
        <section>
          <div className="border-b border-zinc-200/80 px-4 py-2.5 text-xs font-bold text-zinc-500 dark:border-zinc-800/80">
            {t('home.reading', { count: readingPapers.length })}
          </div>
          {readingPapers.map(paper => (
            <PaperHomeCard key={paper.id} paper={paper} />
          ))}
        </section>
      )}

      {/* Recent papers */}
      <section>
        <div className="flex items-center justify-between border-b border-zinc-200/80 px-4 py-2.5 dark:border-zinc-800/80">
          <span className="text-xs font-bold text-zinc-500">
            {readingPapers.length > 0 ? t('home.recent') : t('home.myPapers')} ({recentPapers.length})
          </span>
          <Link to="/library" className="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400">
            {t('home.viewLibrary')}
          </Link>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12 text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : isError ? (
          <div className="px-4 py-8 text-center text-xs text-rose-600 dark:text-rose-400">
            {t('home.loadErrorDetail')}
          </div>
        ) : papers.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-6 w-6" />}
            title={t('home.empty.title')}
            description={t('home.empty.desc')}
          />
        ) : recentPapers.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-zinc-500">
            {t('home.allInReading')}
          </div>
        ) : (
          recentPapers.map(paper => (
            <div key={paper.id}>
              <PaperHomeCard paper={paper} />
            </div>
          ))
        )}
      </section>

      {/* Quick mini legend for paper initials */}
      {papers.length > 0 && (
        <div className="px-4 py-6 text-center text-[11px] text-zinc-400">
          {papers.slice(0, 1).map(p => (
            <span key={p.id}>
              {t('home.tipReveal')} ({paperInitial(p.title)})
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
