import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Report = components['schemas']['CandidateThemesOut']
type Question = components['schemas']['CandidateQuestionOut']
type Ref = components['schemas']['CandidateQuestionRef']
type Hypothesis = components['schemas']['CandidateHypothesisOut']
const BANDS = {
  watch: 'Watch',
  recurring: 'Recurring',
  strong_recurrence: 'Strong recurrence'
} as const
const MISTAKES = {
  conceptual: 'Conceptual',
  revision: 'Revision',
  silly: 'Silly',
  over_elimination: 'Over-elimination'
} as const

export function CandidateThemesPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [request, setRequest] = useState<{ query: string } | null>(null)
  const [report, setReport] = useState<{ request: object; value: Report | null } | null>(null)
  const [selected, setSelected] = useState<{ node: string; ref: Ref } | null>(null)
  const [question, setQuestion] = useState<{ request: object; value: Question | null } | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Hypothesis | 'loading' | null>>({})
  const data = report?.request === request ? report?.value : undefined
  const detail = question?.request === selected ? question?.value : undefined
  const waiting = request !== null && data === undefined
  const byTopic = data?.level === 'topic'

  useEffect(() => {
    if (!request) return
    let alive = true
    void api<Report>('GET', `/pyq/candidate-themes${request.query}`)
      .then((value) => {
        if (alive) setReport({ request, value })
      })
      .catch(() => {
        if (alive) setReport({ request, value: null })
      })
    return () => {
      alive = false
    }
  }, [request])
  useEffect(() => {
    if (!selected) return
    let alive = true
    const { node, ref } = selected
    void api<Question>(
      'GET',
      `/pyq/candidate-themes/question/${encodeURIComponent(ref.question_id)}?node_id=${encodeURIComponent(node)}&revision=${encodeURIComponent(ref.revision)}`
    )
      .then((value) => {
        if (alive) setQuestion({ request: selected, value })
      })
      .catch(() => {
        if (alive) setQuestion({ request: selected, value: null })
      })
    return () => {
      alive = false
    }
  }, [selected])

  const validYear = (value: string): boolean =>
    value === '' || (/^\d{4}$/.test(value) && Number(value) >= 1900 && Number(value) <= 2100)
  const valid = validYear(from) && validYear(to) && (!from || !to || Number(from) <= Number(to))

  const draftHypothesis = (nodeId: string): void => {
    setDrafts((prev) => ({ ...prev, [nodeId]: 'loading' }))
    void api<Hypothesis>('POST', '/pyq/candidate-themes/hypothesis', {
      node_id: nodeId,
      year_from: data?.year_from ?? undefined,
      year_to: data?.year_to ?? undefined,
      use_ai: true
    })
      .then((value) => setDrafts((prev) => ({ ...prev, [nodeId]: value })))
      .catch(() => setDrafts((prev) => ({ ...prev, [nodeId]: null })))
  }

  if (selected) {
    return (
      <Card>
        <section aria-label="Recorded local question" className="flex flex-col gap-4">
          <Button onClick={() => setSelected(null)}>Back to candidate themes</Button>
          {detail === undefined ? (
            <p role="status">Checking exact local question…</p>
          ) : detail === null ? (
            <p role="alert">
              Question or topic edition unavailable. Return and refresh the sample.
            </p>
          ) : (
            <>
              <h2 className="text-lg font-semibold">
                GS-I {detail.year} · Q{detail.number} · page {detail.page}
              </h2>
              <p className="whitespace-pre-wrap break-words">{detail.stem}</p>
              <ol className="list-[lower-alpha] space-y-2 pl-6">
                {detail.options.map((option, index) => (
                  <li key={index} className="break-words">
                    {option}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted">
                Recorded local owner-keyed edition. The saved topic ID does not establish semantic
                re-approval for this question. Answer and private notes are not shown; opening this
                excerpt does not start or score a practice attempt.
              </p>
            </>
          )}
        </section>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start gap-3">
        <Button onClick={onBack}>Back to PYQ workspace</Button>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Retrospective candidate themes</h1>
          <p className="text-sm text-muted">
            Recurrence of saved tag identities in your local GS-I sample, not a prediction of the
            next paper. Treat it as a hypothesis to check.
          </p>
        </div>
      </header>
      <Card>
        <form
          aria-label="Calendar year range"
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!valid || waiting) return
            const params = new URLSearchParams()
            if (from) params.set('year_from', from)
            if (to) params.set('year_to', to)
            setRequest({ query: params.size ? `?${params}` : '' })
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            From year (optional)
            <input
              inputMode="numeric"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value)
                setRequest(null)
              }}
              className="w-36 rounded-md border border-line bg-surface px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            To year (optional)
            <input
              inputMode="numeric"
              value={to}
              onChange={(event) => {
                setTo(event.target.value)
                setRequest(null)
              }}
              className="w-36 rounded-md border border-line bg-surface px-3 py-2"
            />
          </label>
          <Button type="submit" disabled={!valid || waiting}>
            Check local recurrence
          </Button>
        </form>
        {!valid && (
          <p role="alert" className="mt-2 text-sm text-danger">
            Choose an ascending range of years from 1900 to 2100.
          </p>
        )}
        <p className="mt-2 text-xs text-muted">Blank years use the available local sample.</p>
      </Card>
      {waiting && <p role="status">Checking local question and topic evidence…</p>}
      {data === null && <p role="alert">Could not load the sample. Adjust the range or refresh.</p>}
      {data && (
        <>
          {byTopic && (
            <Card>
              <p>
                No reviewed micro-theme exists yet, so this groups your accepted tags by topic (or
                subject). Topic meaning is not reviewed; treat every result as a hypothesis.
              </p>
            </Card>
          )}
          <Card>
            <section aria-label="Local sample denominators" className="flex flex-col gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {data.tagged_questions} distinct questions with structural tag matches ·{' '}
                  {data.tagged_years} tagged years
                </h2>
                <p className="text-sm text-muted">
                  {byTopic
                    ? `${data.multi_tagged_questions} questions have accepted tags under more than one topic. Each counts once per topic, so topic counts are not additive.`
                    : `${data.multi_tagged_questions} questions have multiple accepted stored tag IDs that still exist as reviewed microthemes in this loaded ontology. Each counts once per tag ID, so theme counts are not additive.`}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table
                  aria-label="Local questions by calendar year"
                  className="w-full min-w-[36rem] text-sm tabular-nums"
                >
                  <thead className="text-left text-muted">
                    <tr>
                      {[
                        'Year',
                        'Local rows',
                        'Readable',
                        'Duplicate locator rows',
                        'Owner-keyed eligible',
                        'Structural tag matches',
                        'No structural match'
                      ].map((label) => (
                        <th key={label} scope="col" className="p-2">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.years.map((year) => (
                      <tr key={year.year}>
                        <th scope="row" className="p-2 text-left">
                          {year.year}
                        </th>
                        <td className="p-2">{year.local_rows}</td>
                        <td className="p-2">{year.readable_rows}</td>
                        <td className="p-2">{year.duplicate_locator_rows}</td>
                        <td className="p-2">{year.eligible_questions}</td>
                        <td className="p-2">{year.tagged_questions}</td>
                        <td className="p-2">{year.missing_tags}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.years.length && <p className="p-2 text-sm">No local rows in this range.</p>}
              </div>
              <p className="text-xs text-muted">
                Zero local rows does not mean no official questions. Duplicate locators are excluded
                from eligibility, and the source/key is owner-confirmed locally, not independently
                official-key authenticated.
              </p>
            </section>
          </Card>
          {!data.roster_available ? (
            <Card>
              <p>
                Loaded ontology unavailable. No stored tags can be matched to loaded microtheme IDs.
              </p>
            </Card>
          ) : !data.enough_data ? (
            <Card>
              <p>
                Evidence too sparse: at least 10 tagged questions across 3 calendar years are
                required. No candidate themes shown.
              </p>
            </Card>
          ) : !data.themes.length ? (
            <Card>
              <p>
                No {byTopic ? 'topic' : 'microtheme'} meets the separate recurrence threshold of 3
                questions across 2 years.
              </p>
            </Card>
          ) : (
            <Card>
              <section aria-labelledby="candidate-themes-heading" className="flex flex-col gap-3">
                <h2 id="candidate-themes-heading" className="text-xl font-semibold">
                  {byTopic
                    ? 'Recurring topic tags (hypothesis)'
                    : 'Recurring stored microtheme tag IDs'}
                </h2>
                <p className="text-sm text-muted">
                  Ordered by year spread, then recent calendar-year spread and question count.
                  Recent means the final three calendar years of the selected range
                  {data.year_to ? ` (ending ${data.year_to})` : ''}.
                </p>
                <ul aria-label="Retrospective themes" className="divide-y divide-line">
                  {data.themes.map((theme) => (
                    <li key={theme.node_id} className="flex flex-col gap-2 py-3">
                      <h3 className="font-semibold break-words">{theme.title}</h3>
                      <p className="text-sm">
                        <span className="rounded-md border border-line px-2 py-1">
                          {BANDS[theme.band]} (qualitative band, no probability)
                        </span>
                      </p>
                      {!!theme.distractor_terms.length && (
                        <p className="text-xs text-muted">
                          Recurring distractor terms (wrong options only, unreviewed):{' '}
                          {theme.distractor_terms
                            .map(
                              (row) =>
                                `${row.term} (${row.question_count} questions, ${row.year_count} years)`
                            )
                            .join(' · ')}
                        </p>
                      )}
                      <p className="text-sm tabular-nums">
                        {theme.question_count} distinct questions across {theme.year_count} years ·
                        recent {theme.recent_question_count} across {theme.recent_year_count} years
                      </p>
                      <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                        {Object.entries(theme.counts_by_year).map(([year, count]) => (
                          <span key={year} className="rounded-md border border-line px-2 py-1">
                            {year}: {count}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs text-muted">
                        {theme.distractor_noted_questions} questions with owner distractor notes;
                        owner-labelled mistake questions (nonexclusive):{' '}
                        {Object.entries(MISTAKES)
                          .map(
                            ([key, label]) => `${label} ${theme.mistake_label_questions[key] ?? 0}`
                          )
                          .join(' · ')}
                        .
                      </p>
                      <div>
                        <Button
                          onClick={() => draftHypothesis(theme.node_id)}
                          disabled={drafts[theme.node_id] === 'loading'}
                        >
                          Draft AI hypothesis
                        </Button>
                        {drafts[theme.node_id] === 'loading' && (
                          <p role="status" className="mt-2 text-sm">
                            Drafting an unreviewed hypothesis…
                          </p>
                        )}
                        {drafts[theme.node_id] === null && (
                          <p role="alert" className="mt-2 text-sm">
                            Could not draft a hypothesis. Refresh the sample and try again.
                          </p>
                        )}
                        {drafts[theme.node_id] && drafts[theme.node_id] !== 'loading' && (
                          <div className="mt-2 rounded-lg border border-line p-2 text-sm">
                            <p className="font-medium">
                              {(drafts[theme.node_id] as Hypothesis).label} ·{' '}
                              {(drafts[theme.node_id] as Hypothesis).method === 'ai'
                                ? `AI draft${(drafts[theme.node_id] as Hypothesis).model ? ` (${(drafts[theme.node_id] as Hypothesis).model})` : ''}`
                                : 'template draft'}
                              , not saved
                            </p>
                            <p className="mt-1">
                              {(drafts[theme.node_id] as Hypothesis).hypothesis}
                            </p>
                            {(drafts[theme.node_id] as Hypothesis).notice && (
                              <p className="mt-1 text-xs text-muted">
                                {(drafts[theme.node_id] as Hypothesis).notice}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                      <details className="rounded-lg border border-line p-2">
                        <summary className="cursor-pointer text-sm font-medium">
                          Recorded local questions ({theme.questions.length} shown)
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {theme.questions.map((ref) => (
                            <Button
                              key={ref.question_id}
                              onClick={() => setSelected({ node: theme.node_id, ref })}
                            >
                              {ref.year} Q{ref.number} · p{ref.page}
                            </Button>
                          ))}
                        </div>
                        {!!theme.omitted_questions && (
                          <p className="mt-2 text-xs text-muted">
                            {theme.omitted_questions} further matching questions not shown.
                          </p>
                        )}
                      </details>
                    </li>
                  ))}
                </ul>
                {!!data.omitted_themes && (
                  <p className="text-xs text-muted">
                    {data.omitted_themes} further qualifying themes not shown.
                  </p>
                )}
              </section>
            </Card>
          )}
          <p className="text-xs text-muted">
            Historical tag decisions are only structurally matched to IDs in the checked loaded
            ontology. Semantic re-approval after ontology or question edition changes is not
            verified; these counts are not evidence that the question belongs to the current topic
            meaning. Note presence and owner-labelled mistakes are private local indicators, not
            inferred distractor semantics. This sample is not representative of the future paper,
            and no exam probability or score is calculated.
          </p>
        </>
      )}
    </div>
  )
}
