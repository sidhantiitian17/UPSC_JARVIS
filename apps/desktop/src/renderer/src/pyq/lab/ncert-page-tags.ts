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
