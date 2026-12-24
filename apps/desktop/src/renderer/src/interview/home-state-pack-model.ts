import type { CheckedPassage } from '../reader/checked-source'
import type { ChunkInfo } from '../api/client'
export type HomeInput = { area: string; theme: string; claim: string }
export type HomePack = HomeInput & { questions: string[]; sourceStatus: 'prompt-only' }
const safe = (text: string, max: number, required: boolean): boolean =>
  Array.from(text).length <= max &&
  (!required || !!text.trim()) &&
  !/\p{C}/u.test(text) &&
  !/(?:https?:\/\/|\bwww\.|\S+@\S+|\d{9,})/iu.test(text)
export function buildHomeStatePack(input: HomeInput): HomePack | null {
  if (
    !safe(input.area, 80, true) ||
    !safe(input.theme, 100, true) ||
    !safe(input.claim, 360, false)
  )
    return null
  return {
    area: input.area.trim(),
    theme: input.theme.trim(),
    claim: input.claim.trim(),
    sourceStatus: 'prompt-only',
    questions: [
      'What is the issue in this area, and which observations would you use to distinguish a local example from a wider trend?',
      'Which two groups might experience different benefits or costs? How would you listen to each?',
      'What contrary evidence would change your view? Which parts of your claim remain uncertain?',
      'What feasible action could the district or state administration consider, and what constraint or trade-off would matter?',
      'How would you measure progress fairly, disclose uncertainty and revise the action if it failed?'
    ]
  }
}
const int = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const sha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export function validHomePassage(p: CheckedPassage, doc: number, c: ChunkInfo): boolean {
  return (
    !!p &&
    int(doc, 1) &&
    p.document_id === doc &&
    int(c.id, 1) &&
    p.chunk_id === c.id &&
    int(c.page, 1) &&
    p.page === c.page &&
    int(c.ordinal) &&
    p.ordinal === c.ordinal &&
    int(c.char_start) &&
    p.char_start === c.char_start &&
    int(c.char_end) &&
    p.char_end === c.char_end &&
    typeof p.quote === 'string' &&
    !!p.quote.trim() &&
    p.quote === c.text &&
    Array.from(p.quote).length <= 900 &&
    Array.from(p.quote).length === p.char_end - p.char_start &&
    sha(p.source_digest) &&
    sha(p.book_sha256)
  )
}
