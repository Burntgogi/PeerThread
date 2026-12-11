import { create } from 'zustand'
import type { NoteEntry } from '@xpaper/shared'

type BasketItem = Pick<NoteEntry, 'key'> & { label: string; role?: string }

export function excerptLabel(note: NoteEntry) {
  const quote = [...note.quote.replace(/\s+/gu, ' ')].slice(0, 65).join('')
  const memo = [...note.text.replace(/\s+/gu, ' ').trim()].slice(0, 65).join('')
  const kind = note.kind === 'like' ? '좋아요 메모' : note.kind === 'highlight' ? '좋아요 발췌' : '답글'
  return [kind, memo, note.paper.title, note.seq ? '#' + note.seq : '위치 미확인', quote].filter(Boolean).join(' · ')
}

export const useExcerptBasket = create<{
  items: BasketItem[]
  topic: string
  setTopic: (topic: string) => void
  select: (note: NoteEntry) => void
  remove: (key: string) => void
  setRole: (key: string, role: string) => void
  clear: () => void
}>((set) => ({
  items: [],
  topic: '',
  setTopic: topic => set({ topic }),
  select: note => set(state => state.items.some(item => item.key === note.key) ? state : {
    items: [...state.items, { key: note.key, label: excerptLabel(note) }],
  }),
  remove: key => set(state => ({ items: state.items.filter(item => item.key !== key) })),
  setRole: (key, role) => set(state => ({ items: state.items.map(item => item.key === key ? { ...item, role } : item) })),
  clear: () => set({ items: [] }),
}))
