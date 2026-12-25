/**
 * M6.14 statement trainer helpers. Statements themselves come from the sidecar
 * (exact studied-book lines anchored to a verified PYQ); this module only
 * holds the owner's per-statement marks logic. No fictional statements.
 */
export type StatementMark = boolean | null

/** Count implied by the marks, or null while any statement is still unsure. */
export function countFromMarks(marks: readonly StatementMark[]): number | null {
  if (marks.some((mark) => mark === null)) return null
  return marks.filter((mark) => mark === true).length
}

export function outcomeText(outcome: 'correct' | 'incorrect' | 'skipped'): string {
  if (outcome === 'correct') return 'Count sahi hai.'
  if (outcome === 'skipped') return 'Skipped — skip bhi ek decision hai; source lines neeche dekho.'
  return 'Count galat hai — har statement ki source line se check karo.'
}

/** Right count via wrong statement calls is not mastery; say so plainly. */
export function reasoningWarning(
  outcome: 'correct' | 'incorrect' | 'skipped',
  markCorrect: readonly (boolean | null)[]
): string | null {
  if (outcome !== 'correct') return null
  return markCorrect.some((ok) => ok === false)
    ? 'Count sahi, lekin kuch statement calls galat the — reasoning abhi pakka nahi hai.'
    : null
}
