const counts = [
  'ended_sessions',
  'source_checked_gate_passes',
  'review_ratings',
  'scored_pyq_attempts',
  'mains_submissions'
] as const

export type BriefFacts = Record<(typeof counts)[number], number> & { plan_committed: boolean }
export const BRIEF_RECEIPT = 'jarvis.daily-brief-delivered.v1'

export function canDeliver({
  eligible,
  visible,
  day,
  delivered
}: {
  eligible: boolean
  visible: boolean
  day: string
  delivered: string | null
}): boolean {
  return eligible && visible && (delivered === null || delivered < day)
}

export function readFacts(snapshot: unknown, day: string): BriefFacts | null {
  if (
    typeof snapshot !== 'object' ||
    !snapshot ||
    !('local_date' in snapshot) ||
    snapshot.local_date !== day ||
    !('facts' in snapshot) ||
    typeof snapshot.facts !== 'object' ||
    !snapshot.facts
  )
    return null
  const facts = snapshot.facts as Record<string, unknown>
  if (Object.keys(facts).length !== 6 || typeof facts.plan_committed !== 'boolean') return null
  for (const name of counts) {
    if (typeof facts[name] !== 'number' || !Number.isSafeInteger(facts[name]) || facts[name] < 0)
      return null
  }
  return facts as BriefFacts
}

export function guidance(f: BriefFacts): string {
  const progress = `${f.ended_sessions} ended study sessions · ${f.source_checked_gate_passes} source-checked recall passes · ${f.review_ratings} review ratings · ${f.scored_pyq_attempts} scored PYQ attempts · ${f.mains_submissions} Mains submissions.`
  const plan = f.plan_committed ? 'Plan committed.' : 'Choose a plan before starting another block.'
  const next =
    f.ended_sessions > f.source_checked_gate_passes
      ? 'Check outstanding recall in Today before assuming study retention.'
      : f.review_ratings === 0
        ? 'Check your review queue before new material.'
        : 'Check Today for your next available study action.'
  return `${progress} ${plan} ${next}`
}
