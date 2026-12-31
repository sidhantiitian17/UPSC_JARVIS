import bundle from './ncert-page-tags.json'

/**
 * Machine-drafted NCERT page/paragraph/line tag for one PYQ.
 * Field names match the generic JSONL import schema
 * (scripts/import-ncert-page-tags.mjs), so Prelims, Mains and CSAT
 * tag files all land in the same bundled shape keyed by question id.
 * `owner_verified` stays false until the owner checks the page;
 * nothing here may present a draft as verified.
 */
export type NcertPageTag = {
  subject: string
  status: 'tagged' | 'no_ncert_source'
  ncert_code: string | null
  class: number | null
  book_title: string | null
  chapter_file: string | null
  pdf_page: number | null
  paragraph_index_on_page: number | null
  line_start: number | null
  line_end: number | null
  anchor_short: string | null
  match_reason: string
  owner_verified: boolean
}

const tags = bundle.tags as Record<string, NcertPageTag>

export const ncertTagSources = bundle.sources

export function ncertTagFor(questionId: string): NcertPageTag | undefined {
  return tags[questionId]
}

export function ncertTagCounts(): { total: number; tagged: number; noSource: number } {
  const all = Object.values(tags)
  const tagged = all.filter((tag) => tag.status === 'tagged').length
  return { total: all.length, tagged, noSource: all.length - tagged }
}

/** Searchable text for a tag, so a book or subject search finds the question. */
export function ncertTagSearchText(tag: NcertPageTag | undefined): string {
  if (!tag) return ''
  return [
    'ncert',
    tag.subject,
    tag.status === 'tagged' ? 'tagged' : 'no ncert source',
    tag.book_title ?? '',
    tag.ncert_code ?? '',
    tag.chapter_file ?? ''
  ].join(' ')
}

/** One-line NCERT reference, e.g. "Class 11 · Fundamental of Physical Geography (kegy2) · kegy211.pdf · PDF page 6 · paragraph 2 · lines 29–29". */
export function ncertReference(tag: NcertPageTag, hindi: boolean): string {
  if (tag.status !== 'tagged')
    return hindi
      ? 'इस प्रश्न के लिए कोई NCERT स्रोत नहीं मिला।'
      : 'No NCERT source found for this question.'
  const lines =
    tag.line_start === tag.line_end
      ? `${hindi ? 'पंक्ति' : 'line'} ${tag.line_start}`
      : `${hindi ? 'पंक्तियाँ' : 'lines'} ${tag.line_start}–${tag.line_end}`
  return [
    `${hindi ? 'कक्षा' : 'Class'} ${tag.class}`,
    `${tag.book_title} (${tag.ncert_code})`,
    tag.chapter_file,
    `${hindi ? 'PDF पृष्ठ' : 'PDF page'} ${tag.pdf_page}`,
    `${hindi ? 'अनुच्छेद' : 'paragraph'} ${tag.paragraph_index_on_page}`,
    lines
  ].join(' · ')
}

export type TaggedQuestion = { questionId: string; tag: NcertPageTag }

const byPosition = (a: TaggedQuestion, b: TaggedQuestion): number =>
  (a.tag.pdf_page ?? 0) - (b.tag.pdf_page ?? 0) ||
  (a.tag.paragraph_index_on_page ?? 0) - (b.tag.paragraph_index_on_page ?? 0) ||
  (a.tag.line_start ?? 0) - (b.tag.line_start ?? 0) ||
  a.questionId.localeCompare(b.questionId)

/** Every tagged PYQ pointing into one NCERT chapter file, in page/paragraph/line order. */
export function tagsForNcertChapter(chapterFile: string): TaggedQuestion[] {
  return Object.entries(tags)
    .filter(([, tag]) => tag.status === 'tagged' && tag.chapter_file === chapterFile)
    .map(([questionId, tag]) => ({ questionId, tag }))
    .sort(byPosition)
}

/** The PYQs tagged to one exact NCERT chapter page — the reader's page markers. */
export function tagsForNcertPage(chapterFile: string, pdfPage: number): TaggedQuestion[] {
  return tagsForNcertChapter(chapterFile).filter(({ tag }) => tag.pdf_page === pdfPage)
}

/** Every tagged PYQ pointing into one NCERT book, whatever the chapter. */
export function tagsForNcertBook(ncertCode: string): TaggedQuestion[] {
  return Object.entries(tags)
    .filter(([, tag]) => tag.status === 'tagged' && tag.ncert_code === ncertCode)
    .map(([questionId, tag]) => ({ questionId, tag }))
    .sort(
      (a, b) =>
        (a.tag.chapter_file ?? '').localeCompare(b.tag.chapter_file ?? '') || byPosition(a, b)
    )
}

/**
 * "Prelims 2024 GS-I Q1" for PRE-2024-GS1-001 and "Mains 2016 GS-I Q6"
 * for MAINS-2016-GS1-Q06 (SEQ and dot-suffix subparts included, e.g.
 * MAINS-2020-SOCIOLOGY-II-SEQ03.b); unknown id shapes stay verbatim.
 */
export function pyqLabel(questionId: string): string {
  const prelims = /^PRE-(\d{4})-(GS1|CSAT)-0*(\d+)$/.exec(questionId)
  if (prelims)
    return `Prelims ${prelims[1]} ${prelims[2] === 'GS1' ? 'GS-I' : 'CSAT'} Q${prelims[3]}`
  const mains =
    /^MAINS-(\d{4})-(GS([1-4])|ESSAY|SOCIOLOGY-(I|II))-(?:SEQ|Q|CASE)0*(\d+)(?:-DUP\d+)?(\.[a-z]|[a-z])?$/.exec(
      questionId
    )
  if (!mains) return questionId
  const paper = mains[3]
    ? `GS-${['I', 'II', 'III', 'IV'][Number(mains[3]) - 1]}`
    : mains[2] === 'ESSAY'
      ? 'Essay'
      : `Sociology-${mains[4]}`
  const suffix = mains[6] ? (mains[6].startsWith('.') ? mains[6] : `.${mains[6]}`) : ''
  return `Mains ${mains[1]} ${paper} Q${mains[5]}${suffix}`
}

// Title/path are optional here on purpose: a document record missing either
// (partial fixture, older record) must simply match no NCERT tag, never crash
// the reader that renders page-wise PYQ markers for every opened book.
export type NcertDocumentLike = { id: number; title?: string; path?: string }

/**
 * How a library document matches a tag. "chapter" means the document is the
 * tagged chapter PDF itself, so pdf_page is an exact page in it. "book"
 * means only the book code matches (e.g. a merged whole-book PDF): the
 * chapter-internal pdf_page must not be treated as a page of that document.
 */
export type NcertDocumentMatch = 'chapter' | 'book' | null

function nameTokens(doc: NcertDocumentLike): string[] {
  const base = (doc.path ?? '').split(/[\\/]/).pop() ?? ''
  return `${base} ${doc.title ?? ''}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

export function matchNcertDocument(
  doc: NcertDocumentLike,
  tag: Pick<NcertPageTag, 'ncert_code' | 'chapter_file'>
): NcertDocumentMatch {
  if (!tag.chapter_file || !tag.ncert_code) return null
  const tokens = nameTokens(doc)
  const chapterStem = tag.chapter_file.replace(/\.pdf$/i, '').toLowerCase()
  if (tokens.includes(chapterStem)) return 'chapter'
  if (tokens.includes(tag.ncert_code.toLowerCase())) return 'book'
  return null
}

/** Which NCERT chapter/book a library document is, if the tags know it. */
export function ncertIdentityOfDocument(
  doc: NcertDocumentLike
): { kind: 'chapter'; chapterFile: string } | { kind: 'book'; ncertCode: string } | null {
  const tokens = nameTokens(doc)
  const chapters = new Set<string>()
  const books = new Set<string>()
  for (const tag of Object.values(tags)) {
    if (tag.status !== 'tagged') continue
    if (tag.chapter_file) chapters.add(tag.chapter_file)
    if (tag.ncert_code) books.add(tag.ncert_code)
  }
  for (const chapterFile of chapters)
    if (tokens.includes(chapterFile.replace(/\.pdf$/i, '').toLowerCase()))
      return { kind: 'chapter', chapterFile }
  for (const ncertCode of books)
    if (tokens.includes(ncertCode.toLowerCase())) return { kind: 'book', ncertCode }
  return null
}

/**
 * Find the library document a PYQ's NCERT tag jumps to. An exact chapter
 * PDF wins; a whole-book match is reported as such, never as an exact page.
 */
export function findNcertDocument(
  docs: NcertDocumentLike[],
  tag: NcertPageTag
): { kind: 'chapter' | 'book'; document: NcertDocumentLike } | { kind: 'none' } {
  let book: NcertDocumentLike | undefined
  for (const doc of docs) {
    const match = matchNcertDocument(doc, tag)
    if (match === 'chapter') return { kind: 'chapter', document: doc }
    if (match === 'book' && !book) book = doc
  }
  return book ? { kind: 'book', document: book } : { kind: 'none' }
}
