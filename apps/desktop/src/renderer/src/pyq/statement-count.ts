/**
 * M6.14 statement trainer helpers. Statements themselves come from the sidecar
 * (exact studied-book lines anchored to a verified PYQ); this module only
 * holds the owner's per-statement marks logic. No fictional statements.
 */
import type { Locale } from '../i18n/catalogue'
import { screenText } from '../i18n/screens/types'
import { STATEMENT_TRAINER_MESSAGES } from '../i18n/screens/statement-trainer'

export type StatementMark = boolean | null

/** Count implied by the marks, or null while any statement is still unsure. */
export function countFromMarks(marks: readonly StatementMark[]): number | null {
  if (marks.some((mark) => mark === null)) return null
  return marks.filter((mark) => mark === true).length
}

export function outcomeText(
  outcome: 'correct' | 'incorrect' | 'skipped',
  locale: Locale = 'en'
): string {
  return screenText(STATEMENT_TRAINER_MESSAGES, locale, outcome)
}

/** Right count via wrong statement calls is not mastery; say so plainly. */
export function reasoningWarning(
  outcome: 'correct' | 'incorrect' | 'skipped',
  markCorrect: readonly (boolean | null)[],
  locale: Locale = 'en'
): string | null {
  if (outcome !== 'correct') return null
  return markCorrect.some((ok) => ok === false)
    ? screenText(STATEMENT_TRAINER_MESSAGES, locale, 'reasoningWarning')
    : null
}
