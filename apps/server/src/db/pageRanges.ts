import type { PageRange } from '@xpaper/shared'
import { invalid } from '../http.ts'

const romanDigits = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
  [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
] as const

export function orderedPageRanges(ranges: PageRange[], pageCount: number): PageRange[] {
  const sorted = ranges.toSorted((a, b) => a.start_page - b.start_page)
  for (const [index, range] of sorted.entries()) {
    const endNumber = range.start_number + range.end_page - range.start_page
    if (range.start_page > range.end_page || range.end_page > pageCount ||
      (index > 0 && sorted[index - 1].end_page >= range.start_page) ||
      endNumber > (range.style === 'roman' ? 3999 : 99999))
      invalid('PDF 범위가 겹치거나 쪽 번호가 범위를 벗어납니다.')
  }
  return sorted
}

export function manualPageLabel(ranges: PageRange[], physicalPage: number): string | null {
  const range = ranges.find(item => item.start_page <= physicalPage && item.end_page >= physicalPage)
  if (!range) return null
  const number = range.start_number + physicalPage - range.start_page
  return range.style === 'decimal' ? String(number) : romanLabel(number)
}

function romanLabel(number: number): string {
  let label = ''
  for (const [value, numeral] of romanDigits) {
    const count = Math.floor(number / value)
    label += numeral.repeat(count)
    number -= count * value
  }
  return label
}

export function continuousPrintRange(labels: (string | null)[]): string | null {
  const first = labels[0]
  if (!first || labels.length < 2) return null
  let continuous: boolean
  if (/^\d+$/u.test(first)) {
    const start = Number(first)
    continuous = Number.isSafeInteger(start + labels.length - 1) &&
      labels.every((label, index) => !!label && /^\d+$/u.test(label) && Number(label) === start + index)
  } else {
    let remaining = first.toLowerCase()
    let start = 0
    for (const [value, numeral] of romanDigits) {
      while (remaining.startsWith(numeral)) {
        start += value
        remaining = remaining.slice(numeral.length)
      }
    }
    continuous = !remaining && start > 0 && start + labels.length - 1 <= 3999 &&
      labels.every((label, index) => label?.toLowerCase() === romanLabel(start + index))
  }
  return continuous ? first + '–' + labels.at(-1) : null
}
