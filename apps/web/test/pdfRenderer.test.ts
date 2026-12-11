import { afterEach, expect, it, vi } from 'vitest'
import type { Media } from '@xpaper/shared'
import { evictPaperPdf, mediaImageLru, PdfDroppedError, renderMediaImage } from '../src/lib/pdfRenderer'

const getDocument = vi.hoisted(() => vi.fn())
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument }))

const media: Media = {
  type: 'table', page: 1, bbox: null, display: 'page', label: 'Table 1', caption: null, alt_text: '',
}

function setup() {
  const encoders: ((blob: Blob) => void)[] = []
  const destroy = vi.fn(async () => {})
  const page = {
    getViewport: () => ({ width: 600, height: 800 }),
    render: () => ({ promise: Promise.resolve() }),
    cleanup() {},
  }
  getDocument.mockImplementation(() => ({
    promise: Promise.resolve({ numPages: 1, getPage: async () => page }), destroy,
  }))
  vi.stubGlobal('document', {
    createElement: () => ({ toBlob: (encode: (blob: Blob) => void) => encoders.push(encode) }),
  })
  return { encoders, destroy }
}

afterEach(() => {
  for (let id = 1; id <= 5; id++) evictPaperPdf(id)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('discards an evicted in-flight encoding without removing the replacement render', async () => {
  const { encoders } = setup()
  const options = { paperId: 1, media }
  const old = renderMediaImage(options)
  await vi.waitFor(() => expect(encoders).toHaveLength(1))
  evictPaperPdf(1)
  const fresh = renderMediaImage(options)
  await vi.waitFor(() => expect(encoders).toHaveLength(2))
  encoders[0](new Blob(['old']))
  await expect(old).rejects.toBeInstanceOf(PdfDroppedError)
  expect(mediaImageLru.size).toBe(0)
  const duplicate = renderMediaImage(options)
  encoders[1](new Blob(['new']))
  expect(await duplicate).toBe(await fresh)
  expect(getDocument).toHaveBeenCalledTimes(2)
})

it('lets five active documents finish before trimming to four idle documents', async () => {
  const { encoders, destroy } = setup()
  const work = Array.from({ length: 5 }, (_, i) => renderMediaImage({ paperId: i + 1, media }))
  await vi.waitFor(() => expect(encoders).toHaveLength(5))
  expect(destroy).not.toHaveBeenCalled()
  encoders.forEach(encode => encode(new Blob()))
  await Promise.all(work)
  expect(destroy).toHaveBeenCalledTimes(1)
})

it('keeps different canvas resolution limits distinct', async () => {
  const { encoders } = setup()
  const work = [200, 1000].map(maxCanvasPx => renderMediaImage({ paperId: 1, media, maxCanvasPx }))
  await vi.waitFor(() => expect(encoders).toHaveLength(2))
  encoders.forEach(encode => encode(new Blob()))
  const [small, large] = await Promise.all(work)
  expect(small.width).toBeLessThan(large.width)
  expect(getDocument).toHaveBeenCalledTimes(1)
})
