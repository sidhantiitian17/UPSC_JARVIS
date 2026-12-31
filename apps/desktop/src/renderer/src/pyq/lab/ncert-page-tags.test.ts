import { expect, it } from 'vitest'
import {
  findNcertDocument,
  matchNcertDocument,
  ncertIdentityOfDocument,
  ncertReference,
  ncertTagCounts,
  ncertTagFor,
  ncertTagSearchText,
  ncertTagSources,
  pyqLabel,
  tagsForNcertChapter,
  tagsForNcertPage
} from './ncert-page-tags'
import bundle from './ncert-page-tags.json'

it('bundles the imported Prelims and Mains GS OCR page tags with honest counts', () => {
  expect(ncertTagSources).toEqual([
    { file: 'prelims-page-tagged-combined.jsonl', rows: 663, tagged: 331, no_ncert_source: 332 },
    { file: 'mains-gs-ocr-page-tagged-v4.jsonl', rows: 674, tagged: 291, no_ncert_source: 383 },
    { file: 'prelims-king171-new-import.jsonl', rows: 171, tagged: 128, no_ncert_source: 43 },
    { file: 'prelims-gap119-import.jsonl', rows: 119, tagged: 47, no_ncert_source: 72 },
    { file: 'prelims-missing129-import.jsonl', rows: 129, tagged: 25, no_ncert_source: 104 },
    { file: 'mains-gs1-gs4-split-import.jsonl', rows: 307, tagged: 101, no_ncert_source: 206 },
    { file: 'essay-sociology-ocr-split-import.jsonl', rows: 414, tagged: 112, no_ncert_source: 302 },
    { file: 'prelims18-recovered-tagged.jsonl', rows: 18, tagged: 6, no_ncert_source: 12 },
    { file: 'mains-recovered64-tagged.jsonl', rows: 55, tagged: 10, no_ncert_source: 45 }
  ])
  // Previous bundle: 2345 total, 1026 tagged. Recovered Prelims 18
  // (6 tagged) + recovered Mains 55 (10 tagged) add 73 rows, 16 tagged.
  expect(ncertTagCounts()).toEqual({ total: 2418, tagged: 1042, noSource: 1376 })
  // Multi-question chunk parents are gone; their split sub-questions
  // (dot-suffix ids) carry the tags instead.
  expect(ncertTagFor('MAINS-2016-GS2-SEQ03')).toBeUndefined()
  expect(ncertTagFor('MAINS-2016-GS2-SEQ03.a')?.status).toBe('no_ncert_source')
  expect(ncertTagFor('MAINS-2016-GS1-SEQ01')).toBeUndefined()
  expect(ncertTagFor('MAINS-2016-GS1-SEQ01.a')?.status).toBe('tagged')
  // Recovered rows: tagged ones carry a page reference, the rest say
  // plainly that no NCERT source was found.
  expect(ncertTagFor('PRE-2019-GS1-004')).toMatchObject({ status: 'tagged', owner_verified: false })
  expect(ncertTagFor('PRE-2016-GS1-033')?.status).toBe('no_ncert_source')
  expect(ncertTagFor('MAINS-2016-GS1-Q06')).toMatchObject({ status: 'tagged', owner_verified: false })
  expect(ncertTagFor('MAINS-2019-GS2-Q01')?.status).toBe('no_ncert_source')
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

it('lists the PYQs tagged to one exact NCERT page, in paragraph and line order', () => {
  const page = tagsForNcertPage('hecu113.pdf', 15)
  expect(page).toHaveLength(9)
  expect(page.every(({ tag }) => tag.pdf_page === 15)).toBe(true)
  const positions = page.map(
    ({ tag }) => (tag.paragraph_index_on_page ?? 0) * 1000 + (tag.line_start ?? 0)
  )
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
  expect(tagsForNcertChapter('kegy211.pdf')).toHaveLength(6)
  expect(tagsForNcertPage('kegy211.pdf', 6).map(({ questionId }) => questionId)).toContain(
    'PRE-2024-GS1-001'
  )
  expect(tagsForNcertPage('kegy211.pdf', 999)).toEqual([])
  expect(pyqLabel('PRE-2024-GS1-001')).toBe('Prelims 2024 GS-I Q1')
  expect(pyqLabel('MAIN-2024-GS1-001')).toBe('MAIN-2024-GS1-001')
})

it('labels Mains, Essay and Sociology ids readably instead of raw ids', () => {
  expect(pyqLabel('MAINS-2016-GS1-Q06')).toBe('Mains 2016 GS-I Q6')
  expect(pyqLabel('MAINS-2016-GS1-SEQ01.a')).toBe('Mains 2016 GS-I Q1.a')
  expect(pyqLabel('MAINS-2020-SOCIOLOGY-II-SEQ03.b')).toBe('Mains 2020 Sociology-II Q3.b')
  expect(pyqLabel('MAINS-2019-ESSAY-SEQ02')).toBe('Mains 2019 Essay Q2')
  expect(pyqLabel('PRE-2024-GS1-001')).toBe('Prelims 2024 GS-I Q1')
})

it('matches library documents to chapters exactly and books only as books', () => {
  const tag = ncertTagFor('PRE-2024-GS1-001')!
  const chapter = { id: 7, title: 'kegy211', path: 'C:\\NCERT\\Class 11\\kegy211.pdf' }
  const book = { id: 8, title: 'Fundamental of Physical Geography', path: '/books/kegy2.pdf' }
  const other = { id: 9, title: 'Some novel', path: '/books/novel.pdf' }
  expect(matchNcertDocument(chapter, tag)).toBe('chapter')
  expect(matchNcertDocument(book, tag)).toBe('book')
  expect(matchNcertDocument(other, tag)).toBeNull()
  expect(findNcertDocument([book, chapter], tag)).toEqual({ kind: 'chapter', document: chapter })
  expect(findNcertDocument([book], tag)).toEqual({ kind: 'book', document: book })
  expect(findNcertDocument([other], tag)).toEqual({ kind: 'none' })
  expect(ncertIdentityOfDocument(chapter)).toEqual({ kind: 'chapter', chapterFile: 'kegy211.pdf' })
  expect(ncertIdentityOfDocument(book)).toEqual({ kind: 'book', ncertCode: 'kegy2' })
  expect(ncertIdentityOfDocument(other)).toBeNull()
})

it('treats a document without path or title as no NCERT match instead of crashing', () => {
  const tag = ncertTagFor('PRE-2024-GS1-001')!
  const bare = { id: 10 }
  expect(matchNcertDocument(bare, tag)).toBeNull()
  expect(ncertIdentityOfDocument(bare)).toBeNull()
  expect(findNcertDocument([bare], tag)).toEqual({ kind: 'none' })
  // A title alone can still identify the chapter.
  expect(ncertIdentityOfDocument({ id: 11, title: 'kegy211' })).toEqual({
    kind: 'chapter',
    chapterFile: 'kegy211.pdf'
  })
})
