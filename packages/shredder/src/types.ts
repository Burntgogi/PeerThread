import type { Media, PostMeta, Settings, Source } from '@xpaper/shared'

export type BBox = NonNullable<Source['bbox']>
export interface Span {
  text: string; size: number; bbox: BBox; fontName: string | null
  bold: boolean; italic: boolean; mono: boolean; math: boolean
}
export interface Line { spans: Span[]; bbox: BBox }
export type Block = { page: number; bbox: BBox; lines: Line[] } &
  ({ kind: 'text' | 'image' } | { kind: 'media'; media: Media })
export interface ExtractedDoc {
  pageCount: number
  pages: { width: number; height: number; label?: string }[]
  blocks: Block[]
  info: { title?: string; author?: string }
}
export type Kind = 'text' | 'heading' | 'list' | 'code' | 'media'
export type SectionKind = 'abstract' | 'body' | 'appendix'
export type Options = Settings['shred']
export interface SectionDraft { title: string; level: number; kind: SectionKind; first_seq: number; last_seq: number }
export interface PostDraft {
  seq: number; section: number; thread: number; pos: number; len: number; text: string; kind: Kind
  src_start: number; src_end: number; source: Source; meta: PostMeta
  media?: Media; mediaRefs?: number[]; mentionedBy?: number[]
}
export interface Candidate {
  block: Block
  spans: Span[]
  size: number
  mono: boolean
  numeric: boolean
  text: string
}
