import type { ReviewCard } from '../api/client'

/** Scheduling metadata and the exact prompt, answer and source receipt shown to the learner. */
export function reviewCardIdentity(card: ReviewCard): string {
  const p = card.pyq_source
  return JSON.stringify([
    card.card_id,
    card.question_id,
    card.revision,
    card.due,
    card.subject,
    card.stem,
    card.options,
    card.answer_index,
    card.explanation,
    card.source_quote,
    p
      ? [
          p.question_id,
          p.revision,
          p.year,
          p.paper,
          p.number,
          p.page,
          p.source_url,
          p.source_sha256
        ]
      : null
  ])
}
