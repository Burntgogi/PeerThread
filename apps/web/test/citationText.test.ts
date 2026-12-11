import { test, expect } from 'vitest'
import { splitCitationText } from '../src/lib/citationText'

test('keeps punctuation and maps mixed author-year and numeric citations to the right reference', () => {
  const value = '연구 (홍남희, 2025; Kim et al., 2020) 및 [3].'
  const citations = ['홍남희 2025', 'Kim 2020', '3'].map((label, i) => ({ label, ref_id: i + 1 }))
  const parts = splitCitationText(value, citations)
  expect(parts.map(part => part.text).join('')).toBe(value)
  expect(parts.filter(part => part.citation).map(part => [part.text, part.citation?.ref_id])).toEqual([
    ['홍남희, 2025', 1], ['Kim et al., 2020', 2], ['[3]', 3],
  ])
})
