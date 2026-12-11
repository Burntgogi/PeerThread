import { api, sendProgressKeepalive } from './api'

/** Capture the card visible before an in-timeline jump, including the pixel position above the feed. */
export function readingOrigin(preferredPostId?: number | null) {
  let seq: number | null = null
  let postId: number | null = null
  let viewportTop: number | null = null
  let nearest = Infinity
  for (const element of document.querySelectorAll<HTMLElement>('main [data-reading-seq]')) {
    const card = element.querySelector<HTMLElement>(':scope > [data-post-id]')
    if (preferredPostId !== undefined && !card) continue
    const box = element.getBoundingClientRect()
    if (box.bottom <= 50 || box.top >= window.innerHeight) continue
    const distance = Math.abs(box.top + box.bottom - window.innerHeight)
    const id = card ? Number(card.dataset.postId) : null
    const preferred = preferredPostId != null && id === preferredPostId
    if (preferred || distance < nearest) {
      nearest = distance
      seq = Number(element.dataset.readingSeq)
      postId = id
      viewportTop = box.top
      if (preferred) break
    }
  }
  return { seq, postId, viewportTop, y: window.scrollY }
}

/** A settled card near the middle of the viewport is the resume point, including on rereads. */
export class ReadTracker {
  private maxSeq: number
  private position: { seq: number; observed_at: number } | undefined
  private sentAt = 0
  private observer: IntersectionObserver | null = null
  private visible = new Map<Element, number>()
  private elements = new Map<Element, number>()
  private dwell?: ReturnType<typeof setTimeout>
  private debounce?: ReturnType<typeof setTimeout>
  private paused = false

  constructor(private paperId: number, private revision: number, initialReadSeq: number,
    private onSynced?: (readSeq: number) => void) {
    this.maxSeq = initialReadSeq
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const seq = this.elements.get(entry.target)
          if (seq !== undefined && entry.isIntersecting) this.visible.set(entry.target, seq)
          else this.visible.delete(entry.target)
        }
        this.scheduleDwell()
      }, { threshold: [0, 0.5] })
    }
    window.addEventListener('scroll', this.scheduleDwell, { passive: true })
    window.addEventListener('pagehide', this.handleUnload)
  }

  private scheduleDwell = () => {
    clearTimeout(this.dwell)
    if (this.paused || !this.visible.size) return
    this.dwell = setTimeout(() => {
      if (document.hidden || this.paused || document.querySelector('dialog[open]')) return
      let nearest: number | undefined
      let distance = Infinity
      for (const [element, seq] of this.visible) {
        const box = element.getBoundingClientRect()
        const overlap = Math.min(window.innerHeight, box.bottom) - Math.max(0, box.top)
        if (overlap < Math.min(box.height, window.innerHeight) / 2) continue
        const centerDistance = Math.abs((box.top + box.bottom - window.innerHeight) / 2)
        if (centerDistance < distance) { nearest = seq; distance = centerDistance }
      }
      if (nearest !== undefined) this.markRead(nearest)
    }, 600)
  }

  setPaused(paused: boolean) {
    if (paused === this.paused) return
    this.paused = paused
    this.scheduleDwell()
  }

  updateContext(revision: number, serverReadSeq: number): void {
    if (this.revision !== revision) {
      clearTimeout(this.debounce)
      clearTimeout(this.dwell)
      this.position = undefined
      this.sentAt = 0
      this.maxSeq = serverReadSeq
    }
    this.revision = revision
    this.maxSeq = Math.max(this.maxSeq, serverReadSeq)
  }

  observe(element: Element | null, seq: number): () => void {
    if (!element || !this.observer) return () => {}
    this.elements.set(element, seq)
    this.observer.observe(element)
    return () => {
      this.observer?.unobserve(element)
      this.elements.delete(element)
      this.visible.delete(element)
    }
  }

  markRead(seq: number): void {
    if (this.paused || seq === this.position?.seq) return
    this.position = { seq, observed_at: Math.max(Date.now(), (this.position?.observed_at ?? 0) + 1) }
    this.maxSeq = Math.max(this.maxSeq, seq)
    clearTimeout(this.debounce)
    this.debounce = setTimeout(() => void this.flush(), 1500)
  }

  async flush(keepalive = false): Promise<void> {
    const position = this.position
    if (!position || position.observed_at <= this.sentAt) return
    if (keepalive) {
      sendProgressKeepalive(this.paperId, this.revision, this.maxSeq, position)
      return
    }
    try {
      const { data } = await api.request('progress', {
        params: { id: String(this.paperId) },
        body: { revision: this.revision, read_seq: this.maxSeq, position },
      })
      if (data.revision !== this.revision) return
      this.sentAt = Math.max(this.sentAt, position.observed_at)
      this.onSynced?.(data.read_seq)
    } catch { /* retry on the next observation or pagehide */ }
  }

  private handleUnload = (): void => { void this.flush(true) }

  destroy(): void {
    window.removeEventListener('scroll', this.scheduleDwell)
    window.removeEventListener('pagehide', this.handleUnload)
    clearTimeout(this.dwell)
    clearTimeout(this.debounce)
    this.observer?.disconnect()
    this.elements.clear()
    this.visible.clear()
    void this.flush(true)
  }
}
