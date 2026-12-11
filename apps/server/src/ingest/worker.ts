import { parentPort, workerData } from 'node:worker_threads'
import { shred, shredAbstract } from '@xpaper/shredder'
import type { Settings } from '@xpaper/shared'
import { extractPdf, ExtractError } from './pdf.ts'

export type PdfWork = { path: string } & ({ settings: Settings['shred'] } | { abstractLanguage: 'ko' | 'en' })
const work = workerData as PdfWork
try {
  const doc = await extractPdf(work.path)
  if ('abstractLanguage' in work) {
    parentPort!.postMessage({ result: shredAbstract(doc, work.abstractLanguage) })
  } else {
    parentPort!.postMessage({ stage: 'structure', progress: 0.55 })
    const result = shred(doc, work.settings)
    parentPort!.postMessage({ stage: 'shred', progress: 0.85 })
    if (!result.posts.some(post => post.kind !== 'heading' && /\p{L}/u.test(post.text))) {
      throw new ExtractError('no_text_layer', '읽을 수 있는 텍스트가 없습니다. 스캔본에는 OCR이 필요합니다.')
    }
    parentPort!.postMessage({ result, pageCount: doc.pageCount })
  }
} catch (error) {
  parentPort!.postMessage({ error: error instanceof ExtractError
    ? { code: error.code, message: error.message }
    : { code: 'ingest_failed', message: 'PDF를 분석하지 못했습니다.' } })
}
