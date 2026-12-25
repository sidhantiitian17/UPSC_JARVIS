import type { components } from '@jarvis/shared'
import { ApiError } from '../api/client'

export type BankQuestion = components['schemas']['MainsQuestionOut']
export type BankPaper = NonNullable<BankQuestion['paper']>
export type BankOrigin = NonNullable<BankQuestion['origin']>

export const PAPER_NAMES: Record<BankPaper, string> = {
  'gs-1': 'GS I',
  'gs-2': 'GS II',
  'gs-3': 'GS III',
  'gs-4': 'GS IV',
  'optional-1': 'Optional I',
  'optional-2': 'Optional II'
}
export const PAPERS = Object.keys(PAPER_NAMES) as BankPaper[]

export const ORIGIN_NAMES: Record<BankOrigin, string> = {
  owner: 'Added by you',
  'official-pdf': 'Official paper',
  generated: 'Generated, not from UPSC'
}

export const printedWords = (marks: 10 | 15): number => (marks === 10 ? 150 : 250)

/** Another panel saved a question; the open bank list reads itself again. */
const CHANGED = 'jarvis:mains-bank-changed'
export function announceBankChange(): void {
  window.dispatchEvent(new Event(CHANGED))
}
export function onBankChange(read: () => void): () => void {
  window.addEventListener(CHANGED, read)
  return () => window.removeEventListener(CHANGED, read)
}

export function problem(error: unknown, fallback: string): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string' ? detail : fallback
}
