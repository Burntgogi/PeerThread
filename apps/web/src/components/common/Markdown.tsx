import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import rehypeKatex from 'rehype-katex'
import {
  XPAPER_SEQ_PREFIX,
  parseXPaperSeqHref,
  remarkPostRefs,
  normalizeLatexDelimiters,
} from '../../lib/postRefLinkify'

interface MarkdownProps {
  content: string
  allowedSeqs?: number[]
  className?: string
  paperId?: number
  onJumpToSeq?: (seq: number) => void
}

/**
 * Safe Markdown + KaTeX renderer for agent replies:
 * - No rehype-raw (raw HTML is never executed or rendered as HTML)
 * - External images are never auto-loaded (rendered as plain text description/link)
 * - Links only allow http/https/mailto and internal xpaper-seq:<N> post references
 * - Explicitly styled headings, lists, code, blockquotes, and display/inline KaTeX
 *   (does not rely on @tailwindcss/typography)
 */
export function Markdown({ content, className = '', paperId, onJumpToSeq, allowedSeqs }: MarkdownProps) {
  const enablePostRefs = paperId !== undefined || onJumpToSeq !== undefined
  const prepared = useMemo(
    () => normalizeLatexDelimiters(content),
    [content],
  )

  return (
    <div
      className={`max-w-none break-words text-[15px] leading-relaxed text-zinc-900 dark:text-zinc-100 ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={enablePostRefs ? [remarkMath, remarkPostRefs] : [remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        urlTransform={url => {
          const trimmed = url.trim()
          if (trimmed.startsWith(XPAPER_SEQ_PREFIX) && parseXPaperSeqHref(trimmed) !== null) {
            return trimmed
          }
          if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed
          return ''
        }}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-3 mb-1.5 text-[18px] font-extrabold tracking-tight text-zinc-950 first:mt-0 dark:text-white">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3 mb-1.5 border-b border-zinc-200/70 pb-1 text-[16px] font-bold tracking-tight text-zinc-950 first:mt-0 dark:border-zinc-800/80 dark:text-white">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2.5 mb-1 text-[15px] font-bold text-zinc-900 first:mt-0 dark:text-zinc-100">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="mt-2 mb-1 text-[14px] font-semibold text-zinc-800 first:mt-0 dark:text-zinc-200">
              {children}
            </h4>
          ),
          p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-5 marker:text-zinc-400 dark:marker:text-zinc-500">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-5 marker:font-mono marker:text-xs marker:text-zinc-500">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-bold text-zinc-950 dark:text-white">{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-sky-500 bg-sky-50/40 py-1 pr-2 pl-3 text-[14px] text-zinc-700 dark:bg-sky-950/20 dark:text-zinc-300">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-zinc-200 dark:border-zinc-800" />,
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-xl border border-zinc-200/80 bg-zinc-100 p-3 font-mono text-[13px] leading-relaxed text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
              {children}
            </pre>
          ),
          code: ({ className: codeClassName, children }) => {
            const isBlock = Boolean(codeClassName && codeClassName.includes('language-'))
            if (isBlock) {
              return <code className={codeClassName}>{children}</code>
            }
            return (
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[13px] text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                {children}
              </code>
            )
          },
          img: ({ alt, src }) => (
            <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              [외부 이미지 차단됨{alt ? `: ${alt}` : ''}{src ? ` (${src})` : ''}]
            </span>
          ),
          a: ({ href, children }) => {
            const refSeq = parseXPaperSeqHref(href)
            if (refSeq !== null) {
              if (allowedSeqs && !allowedSeqs.includes(refSeq)) return <span>{children}</span>
              const pillClass =
                'inline-flex items-center rounded-md bg-sky-500/12 px-1 py-0 font-mono text-[12.5px] font-semibold text-sky-700 transition-colors hover:bg-sky-500/25 dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500/30'
              if (onJumpToSeq) {
                return (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation()
                      onJumpToSeq(refSeq)
                    }}
                    title={`게시물 #${refSeq} 위치로 이동`}
                    className={pillClass}
                  >
                    {children}
                  </button>
                )
              }
              if (paperId !== undefined) {
                return (
                  <Link
                    to={`/papers/${paperId}?seq=${refSeq}`}
                    onClick={e => e.stopPropagation()}
                    title={`게시물 #${refSeq} 위치로 이동`}
                    className={pillClass}
                  >
                    {children}
                  </Link>
                )
              }
            }

            if (!href) return <span>{children}</span>
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={e => e.stopPropagation()}
                className="text-sky-600 underline hover:text-sky-500 dark:text-sky-400"
              >
                {children}
              </a>
            )
          },
        }}
      >
        {prepared}
      </ReactMarkdown>
    </div>
  )
}
