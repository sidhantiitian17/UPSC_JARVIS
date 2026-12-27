import type { components } from '@jarvis/shared'

type Schemas = components['schemas']
type Status = Schemas['RoomStatus']
type Level = NonNullable<Status['preparation']['level']>
type Assessment = Schemas['Assessment']
const LEVELS: Record<Level, string> = {
  foundation: 'Foundation',
  developing: 'Developing',
  advanced: 'Advanced',
  'board-ready': 'Board-ready'
}

/** How far the owner has prepared, from their own records on this PC. */
export function PreparationCard({
  preparation: { level, why, basis, subjects, headings },
  last
}: Pick<Status, 'preparation' | 'last'>): React.JSX.Element {
  const lines: [string, string][] = [
    [
      'Syllabus read and recalled',
      level === null ? 'nothing counted yet' : `${basis.coverage_pct}%`
    ],
    [
      'Revised in the last 45 days',
      basis.revision_score_pct === null ? 'nothing due yet' : `${basis.revision_score_pct}%`
    ],
    [
      'Interview practice',
      basis.mock_score_pct === null
        ? 'none yet'
        : `${basis.mock_score_pct} of 100 (${basis.mocks_taken} ${basis.mocks_taken === 1 ? 'interview' : 'interviews'})`
    ]
  ]
  return (
    <section aria-label="My preparation level" className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">
        My preparation level: {level === null ? 'not known yet' : LEVELS[level]}
      </h3>
      <ol className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(LEVELS) as Level[]).map((name) => (
          <li
            key={name}
            aria-current={name === level ? 'step' : undefined}
            className={`rounded-lg border px-3 py-1 ${name === level ? 'border-accent font-semibold' : 'border-line text-muted'}`}
          >
            {LEVELS[name]}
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
          <summary className="cursor-pointer text-sm font-semibold">
            Topics the board may ask from
          </summary>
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
          {headings === 1 ? 'One heading was' : `${headings} headings were`} read as a whole. Tag
          such readings to the smaller parts, so that they count.
        </p>
      )}
      <p className="text-sm text-muted">
        Counted on this PC from readings whose recall check you passed. It is an estimate, not a
        prediction.
      </p>
      {last?.assessment && (
        <>
          <p className="text-sm">In your last interview:</p>
          <AssessmentView assessment={last.assessment} />
        </>
      )}
    </section>
  )
}

/** What the agent concluded from the answers. Its words are plain text. */
export function AssessmentView({ assessment }: { assessment: Assessment }): React.JSX.Element {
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
      aria-label="How prepared you were"
      className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm"
    >
      <p>
        The agent judged your answers:{' '}
        <strong>{LEVELS[assessment.assessed_preparation_level]}</strong>
      </p>
      {list('To work on', assessment.coverage_gaps)}
      {list('Strong', assessment.strong_areas)}
      {assessment.note && <p className="wrap-anywhere">{assessment.note}</p>}
    </section>
  )
}
