import type { components } from '@jarvis/shared'

export type ContentScore = components['schemas']['ContentScore']

const range = (r: { low: number; high: number }): string =>
  r.low === r.high ? `${r.low}` : `${r.low} to ${r.high}`

/** The content part of a practice score. The coaching report shows the same component. */
export function ContentScoreView({ score }: { score: ContentScore }): React.JSX.Element {
  return (
    <section aria-label="Content practice score" className="rounded-lg border border-line p-3">
      <p>
        <span className="text-2xl font-semibold tabular-nums">{range(score)}</span> out of 100 ·{' '}
        {score.label}
      </p>
      <p className="mt-1 text-sm text-muted">
        Middle value {score.median}, from {score.passes} separate readings by{' '}
        {score.models.join(', ')}. This is not a UPSC mark, and AI can be mistaken.
      </p>
      {score.wide && (
        <p className="mt-1 text-sm">
          The readings differ a lot, so trust the remarks more than the number.
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-3 text-sm">
        {score.criteria.map((c) => (
          <li key={c.id} className="border-t border-line pt-2">
            <p>
              <span className="font-semibold">{c.title}</span>{' '}
              <span className="tabular-nums">
                {range(c)} (middle {c.median})
              </span>
            </p>
            {c.evidence ? (
              <>
                <blockquote className="mt-1 border-l-2 border-line pl-3 text-muted whitespace-pre-line wrap-anywhere">
                  {c.evidence.quote}
                </blockquote>
                {c.evidence.comment && <p className="mt-1 wrap-anywhere">{c.evidence.comment}</p>}
              </>
            ) : (
              <p className="text-muted">No exact words of your answer were quoted for this.</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
