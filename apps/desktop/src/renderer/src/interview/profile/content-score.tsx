import {
  useInterviewProfileText,
  type InterviewProfileText
} from '../../i18n/screens/interview-profile'
import type { components } from '@jarvis/shared'

export type ContentScore = components['schemas']['ContentScore']

const range = (r: { low: number; high: number }, txt: InterviewProfileText): string =>
  r.low === r.high ? String(r.low) : txt('scoreRange', { low: r.low, high: r.high })

/** The content part of a practice score. The coaching report shows the same component. */
export function ContentScoreView({ score }: { score: ContentScore }): React.JSX.Element {
  const txt = useInterviewProfileText()
  return (
    <section
      aria-label={txt('contentScore')}
      className="min-w-0 rounded-lg border border-line p-3 [overflow-wrap:anywhere]"
    >
      <p>
        <span className="text-2xl font-semibold tabular-nums">{range(score, txt)}</span>{' '}
        {txt('scoreOf')} {score.label}
      </p>
      <p className="mt-1 text-sm text-muted">
        {txt('scoreMedian', {
          median: score.median,
          passes: score.passes,
          models: score.models.join(', ')
        })}
      </p>
      {score.wide && <p className="mt-1 text-sm">{txt('scoreWide')}</p>}
      <ul className="mt-3 flex flex-col gap-3 text-sm">
        {score.criteria.map((c) => (
          <li key={c.id} className="border-t border-line pt-2">
            <p>
              <span className="font-semibold">{c.title}</span>{' '}
              <span className="tabular-nums">
                {range(c, txt)} {txt('middleSuffix', { value: c.median })}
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
              <p className="text-muted">{txt('noQuote')}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
