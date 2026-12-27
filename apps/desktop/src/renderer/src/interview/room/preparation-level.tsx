import type { components } from '@jarvis/shared'
import {
  usePanelRoomText,
  type InterviewPanelRoomKey
} from '../../i18n/screens/interview-panel-room'

type Schemas = components['schemas']
type Status = Schemas['RoomStatus']
type Level = NonNullable<Status['preparation']['level']>
type Assessment = Schemas['Assessment']
const LEVELS: Record<Level, InterviewPanelRoomKey> = {
  foundation: 'foundation',
  developing: 'developing',
  advanced: 'advanced',
  'board-ready': 'boardReady'
}

/** How far the owner has prepared, from their own records on this PC. */
export function PreparationCard({
  preparation: { level, why, basis, subjects, headings },
  last
}: Pick<Status, 'preparation' | 'last'>): React.JSX.Element {
  const tx = usePanelRoomText()
  const lines: [string, string][] = [
    [tx('syllabusRead'), level === null ? tx('counted') : `${basis.coverage_pct}%`],
    [
      tx('revised45'),
      basis.revision_score_pct === null ? tx('noDue') : `${basis.revision_score_pct}%`
    ],
    [
      tx('practice'),
      basis.mock_score_pct === null
        ? tx('noneYet')
        : tx(basis.mocks_taken === 1 ? 'mockOne' : 'mockMany', {
            score: basis.mock_score_pct,
            count: basis.mocks_taken
          })
    ]
  ]
  return (
    <section aria-label={tx('levelRegion')} className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">
        {tx('level', { level: level === null ? tx('unknown') : tx(LEVELS[level]) })}
      </h3>
      <ol className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(LEVELS) as Level[]).map((name) => (
          <li
            key={name}
            aria-current={name === level ? 'step' : undefined}
            className={`rounded-lg border px-3 py-1 ${name === level ? 'border-accent font-semibold' : 'border-line text-muted'}`}
          >
            {tx(LEVELS[name])}
          </li>
        ))}
      </ol>
      <p className="text-sm">{why}</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {lines.map(([name, value]) => (
          <div key={name}>
            <dt className="text-muted">{name}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {subjects.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{tx('topicsBoard')}</summary>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {subjects.map((s) => (
              <li key={s.subject} className="wrap-anywhere">
                <span className="font-semibold">
                  {s.subject}, {s.coverage_pct}%:
                </span>{' '}
                {s.covered_topics.join('; ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      {level !== null && headings > 0 && (
        <p className="text-sm">
          {tx(headings === 1 ? 'headingOne' : 'headingMany', { count: headings })}
        </p>
      )}
      <p className="text-sm text-muted">{tx('estimate')}</p>
      {last?.assessment && (
        <>
          <p className="text-sm">{tx('last')}</p>
          <AssessmentView assessment={last.assessment} />
        </>
      )}
    </section>
  )
}

/** What the agent concluded from the answers. Its words are plain text. */
export function AssessmentView({ assessment }: { assessment: Assessment }): React.JSX.Element {
  const tx = usePanelRoomText()
  const list = (title: string, items: string[]): React.JSX.Element | null =>
    items.length === 0 ? null : (
      <div>
        <p className="font-semibold">{title}</p>
        <ul className="list-disc pl-5">
          {items.map((item, i) => (
            <li key={i} className="wrap-anywhere">
              {item}
            </li>
          ))}
        </ul>
      </div>
    )
  return (
    <section
      aria-label={tx('assessment')}
      className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm"
    >
      <p>
        {tx('judged')} <strong>{tx(LEVELS[assessment.assessed_preparation_level])}</strong>
      </p>
      {list(tx('workOn'), assessment.coverage_gaps)}
      {list(tx('strong'), assessment.strong_areas)}
      {assessment.note && <p className="wrap-anywhere">{assessment.note}</p>}
    </section>
  )
}
