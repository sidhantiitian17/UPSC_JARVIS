import { expect, it } from 'vitest'
import {
  ncertReference,
  ncertTagCounts,
  ncertTagFor,
  ncertTagSearchText,
  ncertTagSources
} from './ncert-page-tags'
import bundle from './ncert-page-tags.json'

it('bundles the imported Prelims page tags with honest counts', () => {
  expect(ncertTagSources).toEqual([
    { file: 'prelims-page-tagged-combined.jsonl', rows: 663, tagged: 331, no_ncert_source: 332 }
  ])
  expect(ncertTagCounts()).toEqual({ total: 663, tagged: 331, noSource: 332 })
})

it('never claims owner verification or a page it does not have', () => {
  for (const tag of Object.values(bundle.tags)) {
    expect(tag.owner_verified).toBe(false)
    expect(tag.match_reason.length).toBeGreaterThan(0)
    if (tag.status === 'tagged') {
      expect(tag.book_title).toBeTruthy()
      expect(tag.pdf_page).toBeGreaterThan(0)
      expect(tag.paragraph_index_on_page).toBeGreaterThan(0)
      expect(tag.line_end).toBeGreaterThanOrEqual(tag.line_start ?? 0)
    } else {
      expect(tag.status).toBe('no_ncert_source')
      expect(tag.book_title).toBeNull()
      expect(tag.pdf_page).toBeNull()
      expect(tag.paragraph_index_on_page).toBeNull()
      expect(tag.line_start).toBeNull()
    }
  }
})

it('formats the full page, paragraph and line reference', () => {
  const tag = ncertTagFor('PRE-2024-GS1-001')
  expect(tag).toMatchObject({ status: 'tagged', subject: 'Geography', owner_verified: false })
  expect(ncertReference(tag!, false)).toBe(
    'Class 11 · Fundamental of Physical Geography (kegy2) · kegy211.pdf · PDF page 6 · paragraph 2 · line 29'
  )
  expect(ncertTagSearchText(tag)).toContain('Fundamental of Physical Geography')
})

it('says plainly when there is no NCERT source and for unknown questions', () => {
  const tag = ncertTagFor('PRE-2016-GS1-002')
  expect(tag?.status).toBe('no_ncert_source')
  expect(ncertReference(tag!, false)).toBe('No NCERT source found for this question.')
  expect(ncertTagFor('PRE-1999-GS1-001')).toBeUndefined()
  expect(ncertTagSearchText(undefined)).toBe('')
})
