import type { components } from '@jarvis/shared'
type Passage = components['schemas']['ComparedPassage']
export type Preview = {
  status: 'verified' | 'pending'
  passage: Passage | null
  receipt: string | null
}
const hex = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const integer = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const validPassage = (value: Passage | null, target: string): boolean =>
  !!value &&
  integer(value.document_id, 1) &&
  integer(value.chunk_id, 1) &&
  String(value.chunk_id) === target &&
  integer(value.page, 1) &&
  integer(value.ordinal) &&
  integer(value.char_start) &&
  integer(value.char_end) &&
  value.char_end > value.char_start &&
  typeof value.quote === 'string' &&
  !!value.quote.trim() &&
  Array.from(value.quote).length <= 900 &&
  Array.from(value.quote).length === value.char_end - value.char_start &&
  hex(value.book_sha256) &&
  hex(value.source_digest)
export const complete = (value: Preview, target: string): boolean =>
  !!value &&
  value.status === 'verified' &&
  hex(value.receipt) &&
  validPassage(value.passage, target)
