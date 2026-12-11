import { z } from 'zod'

const entriesSchema = z.array(z.object({
  title: z.string().min(1).max(500),
  DOI: z.string().max(500).optional(),
  'container-title': z.string().max(500).optional(),
  author: z.array(z.object({ family: z.string().optional(), given: z.string().optional(), literal: z.string().optional() })).max(100).optional(),
  issued: z.object({ 'date-parts': z.array(z.array(z.number())) }).optional(),
})).min(1).max(5000)

export function readCsl(text: string) {
  return entriesSchema.parse(JSON.parse(text)).map(entry => {
    const year = entry.issued?.['date-parts'][0]?.[0]
    return {
      title: entry.title,
      authors: entry.author?.map(name => name.literal ?? [name.given, name.family].filter(Boolean).join(' ')).filter(Boolean).join(', ') ?? '',
      year: Number.isInteger(year) && year! >= 1000 && year! <= 9999 ? String(year) : '',
      venue: entry['container-title'] ?? '',
      doi: entry.DOI ?? '',
    }
  })
}

