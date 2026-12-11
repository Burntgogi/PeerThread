// CC0 self-authored onboarding sample PDF (no external copyrighted content).
// Produces a clean 2-page PDF 1.4 document using standard Helvetica/Helvetica-Bold fonts
// so pdf.js extracts title, authors, abstract, numbered sections, citations, and references reliably.

function escapePdfText(text: string): string {
  return text.replace(/\\/gu, '\\\\').replace(/\(/gu, '\\(').replace(/\)/gu, '\\)')
}

type Line = { text: string; size?: number; bold?: boolean; gap?: number }

function buildPageStream(lines: Line[]): string {
  const ops: string[] = ['BT']
  let y = 760
  for (const line of lines) {
    const size = line.size ?? 11
    const font = line.bold ? 'F2' : 'F1'
    y -= line.gap ?? (size + 5)
    ops.push(`/${font} ${size} Tf`)
    ops.push(`1 0 0 1 60 ${y} Tm`)
    ops.push(`(${escapePdfText(line.text)}) Tj`)
  }
  ops.push('ET')
  return ops.join('\n') + '\n'
}

export function buildSampleGuidePdf(): Buffer {
  const page1 = buildPageStream([
    { text: 'X_paper Quickstart: Reading Research Papers as a Timeline', size: 17, bold: true, gap: 20 },
    { text: 'X_paper Onboarding Guide (CC0 Public Domain Sample)', size: 11, gap: 18 },
    { text: '2026', size: 10, gap: 14 },
    { text: 'Abstract', size: 13, bold: true, gap: 24 },
    { text: 'Long PDFs discourage daily reading because dense pages hide natural stopping points.' },
    { text: 'X_paper splits each paper into short ~120-character timeline cards while keeping every' },
    { text: 'paragraph linked as a thread. Readers reveal 30 cards at a time, bookmark key claims' },
    { text: 'with likes and notes, verify quotes against the original PDF page, and ask AI agents' },
    { text: 'grounded questions without leaving their local library [1].' },
    { text: '1. Introduction', size: 13, bold: true, gap: 24 },
    { text: 'Researchers often open a paper between meetings and lose their place by the next day.' },
    { text: 'Instead of scrolling an endless page view, X_paper turns the body into bite-sized posts' },
    { text: 'that flow top to bottom. Press N or click Reveal +30 at the top to load the next batch.' },
    { text: 'Your reading progress and resume card stay synchronized automatically in local SQLite.' },
    { text: 'When a sentence matters for your seminar or literature review, press L to like the card' },
    { text: 'or M to attach a note with #tags such as #method or #baseline [2].' },
    { text: '2. Core Reading Workflow', size: 13, bold: true, gap: 24 },
    { text: 'Every card preserves its source page number and paragraph boundaries. If a paragraph' },
    { text: 'spans multiple cards, the Excerpt Basket can export the complete original paragraph' },
    { text: 'together with citation keys, BibTeX metadata, and a direct link back to the card.' },
    { text: 'Use the outline drawer to jump directly to Results or Conclusion via Preview without' },
    { text: 'losing your sequential reading position. Closing the preview returns you immediately' },
    { text: 'to the exact card you were reading.' },
  ])

  const page2 = buildPageStream([
    { text: '3. Grounded AI Agents and Local Privacy', size: 13, bold: true, gap: 20 },
    { text: 'X_paper runs its agent core on the Pi harness (pi-ai and pi-agent-core). Mention' },
    { text: '@summarizer or @critic inside any card thread to request an explanation, critique,' },
    { text: 'or a compact 120-character summary thread. Agents use read-only tools to inspect posts,' },
    { text: 'search keywords, and read references, and every reply is checked against cited post' },
    { text: 'numbers and PDF pages [1, 2].' },
    { text: 'Out of the box, @summarizer and @critic start in Practice (Mock) mode so you can test' },
    { text: 'mentions safely without an API key. Open Connections in the left rail to sign in with' },
    { text: 'a subscription provider, enter an API key, or attach a local OpenAI-compatible server' },
    { text: 'such as LM Studio, llama.cpp, or vLLM. Once connected, switch the default agents in' },
    { text: 'one click to start receiving live model responses.' },
    { text: 'For unpublished manuscripts, enable Block all AI requests inside Bibliography settings' },
    { text: 'to guarantee zero outbound prompts for that paper.' },
    { text: '4. Next Steps', size: 13, bold: true, gap: 24 },
    { text: 'Try these four actions right now on this sample paper: (1) click +30 or press N to' },
    { text: 'reveal more cards, (2) press L or M on any card to save a highlight with #quickstart,' },
    { text: '(3) open Excerpts or My Notes to export Markdown, and (4) drop your own PDF onto Home.' },
    { text: 'References', size: 13, bold: true, gap: 24 },
    { text: '[1] X_paper Contributors. Local-First Timeline Reading for Scientific Papers. 2026.' },
    { text: '[2] Pi Harness Documentation. Modular Provider and Tool Runtime for Agents. 2026.' },
  ])

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 8 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `7 0 obj\n<< /Length ${Buffer.byteLength(page1, 'ascii')} >>\nstream\n${page1}endstream\nendobj\n`,
    `8 0 obj\n<< /Length ${Buffer.byteLength(page2, 'ascii')} >>\nstream\n${page2}endstream\nendobj\n`,
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'))
    pdf += obj
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii')
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += '0000000000 65535 f \n'
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n'
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'ascii')
}
