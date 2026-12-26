import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import {
  PYQ_NOTEBOOK_THEMES_MESSAGES,
  usePyqNotebookThemesText
} from '../i18n/screens/pyq-notebook-themes'
import { Card } from '../components/ui/card'

type Report = components['schemas']['CandidateThemesOut']
type Question = components['schemas']['CandidateQuestionOut']
type Ref = components['schemas']['CandidateQuestionRef']
type Hypothesis = components['schemas']['CandidateHypothesisOut']
const MISTAKES = ['conceptual', 'revision', 'silly', 'over_elimination'] as const

export function CandidateThemesPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = usePyqNotebookThemesText()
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
        <section aria-label={text('recorded')} className="flex flex-col gap-4">
          <Button onClick={() => setSelected(null)}>{text('backThemes')}</Button>
          {detail === undefined ? (
            <p role="status">{text('checkingQuestion')}</p>
          ) : detail === null ? (
            <p role="alert">{text('unavailable')}</p>
          ) : (
            <>
              <h2 className="text-lg font-semibold">
                {text('detailHeading', {
                  year: detail.year,
                  number: detail.number,
                  page: detail.page
                })}
              </h2>
              <p className="whitespace-pre-wrap break-words">{detail.stem}</p>
              <ol className="list-[lower-alpha] space-y-2 pl-6">
                {detail.options.map((option, index) => (
                  <li key={index} className="break-words">
                    {option}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted">{text('detailIntro')}</p>
            </>
          )}
        </section>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start gap-3">
        <Button onClick={onBack}>{text('backWorkspace')}</Button>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">{text('themes')}</h1>
          <p className="text-sm text-muted">{text('themesIntro')}</p>
        </div>
      </header>
      <Card>
        <form
          aria-label={text('range')}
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
            {text('from')}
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
            {text('to')}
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
            {text('check')}
          </Button>
        </form>
        {!valid && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {text('invalidRange')}
          </p>
        )}
        <p className="mt-2 text-xs text-muted">{text('blankYears')}</p>
      </Card>
      {waiting && <p role="status">{text('checkingSample')}</p>}
      {data === null && <p role="alert">{text('sampleError')}</p>}
      {data && (
        <>
          {byTopic && (
            <Card>
              <p>{text('topicFallback')}</p>
            </Card>
          )}
          <Card>
            <section aria-label={text('denominators')} className="flex flex-col gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {text('distinct', { questions: data.tagged_questions, years: data.tagged_years })}
                </h2>
                <p className="text-sm text-muted">
                  {text(byTopic ? 'multipleTopic' : 'multipleMicro', {
                    questions: data.multi_tagged_questions
                  })}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table
                  aria-label={text('table')}
                  className="w-full min-w-[36rem] text-sm tabular-nums"
                >
                  <thead className="text-left text-muted">
                    <tr>
                      {(
                        [
                          'yearColumn',
                          'localRows',
                          'readable',
                          'duplicates',
                          'eligible',
                          'structural',
                          'noStructural'
                        ] as const
                      ).map((key) => (
                        <th key={key} scope="col" className="p-2">
                          {text(key)}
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
                {!data.years.length && <p className="p-2 text-sm">{text('noRows')}</p>}
              </div>
              <p className="text-xs text-muted">{text('denominatorsIntro')}</p>
            </section>
          </Card>
          {!data.roster_available ? (
            <Card>
              <p>{text('noRoster')}</p>
            </Card>
          ) : !data.enough_data ? (
            <Card>
              <p>{text('sparse')}</p>
            </Card>
          ) : !data.themes.length ? (
            <Card>
              <p>{text(byTopic ? 'noTopic' : 'noMicro')}</p>
            </Card>
          ) : (
            <Card>
              <section aria-labelledby="candidate-themes-heading" className="flex flex-col gap-3">
                <h2 id="candidate-themes-heading" className="text-xl font-semibold">
                  {text(byTopic ? 'recurringTopics' : 'recurringMicro')}
                </h2>
                <p className="text-sm text-muted">
                  {text('orderIntro')}
                  {data.year_to ? text('ending', { year: data.year_to }) : ''}.
                </p>
                <ul aria-label={text('retrospective')} className="divide-y divide-line">
                  {data.themes.map((theme) => (
                    <li key={theme.node_id} className="flex flex-col gap-2 py-3">
                      <h3 className="font-semibold break-words">{theme.title}</h3>
                      <p className="text-sm">
                        <span className="rounded-md border border-line px-2 py-1">
                          {text('band', { band: text(theme.band) })}
                        </span>
                      </p>
                      {!!theme.distractor_terms.length && (
                        <p className="text-xs text-muted">
                          {text('terms')}{' '}
                          {theme.distractor_terms
                            .map((row) =>
                              text('termCounts', {
                                term: row.term,
                                questions: row.question_count,
                                years: row.year_count
                              })
                            )
                            .join(' · ')}
                        </p>
                      )}
                      <p className="text-sm tabular-nums">
                        {text('spread', {
                          questions: theme.question_count,
                          years: theme.year_count,
                          recentQuestions: theme.recent_question_count,
                          recentYears: theme.recent_year_count
                        })}
                      </p>
                      <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                        {Object.entries(theme.counts_by_year).map(([year, count]) => (
                          <span key={year} className="rounded-md border border-line px-2 py-1">
                            {year}: {count}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs text-muted">
                        {text('ownerNotes', { questions: theme.distractor_noted_questions })}{' '}
                        {MISTAKES.map(
                          (key) => `${text(key)} ${theme.mistake_label_questions[key] ?? 0}`
                        ).join(' · ')}
                        .
                      </p>
                      <div>
                        <Button
                          onClick={() => draftHypothesis(theme.node_id)}
                          disabled={drafts[theme.node_id] === 'loading'}
                        >
                          {text('draft')}
                        </Button>
                        {drafts[theme.node_id] === 'loading' && (
                          <p role="status" className="mt-2 text-sm">
                            {text('drafting')}
                          </p>
                        )}
                        {drafts[theme.node_id] === null && (
                          <p role="alert" className="mt-2 text-sm">
                            {text('draftError')}
                          </p>
                        )}
                        {drafts[theme.node_id] && drafts[theme.node_id] !== 'loading' && (
                          <div className="mt-2 rounded-lg border border-line p-2 text-sm">
                            <p className="font-medium">
                              {(drafts[theme.node_id] as Hypothesis).label ===
                              PYQ_NOTEBOOK_THEMES_MESSAGES.en.unreviewed
                                ? text('unreviewed')
                                : (drafts[theme.node_id] as Hypothesis).label}{' '}
                              ·{' '}
                              {(drafts[theme.node_id] as Hypothesis).method === 'ai'
                                ? `${text('aiDraft')}${(drafts[theme.node_id] as Hypothesis).model ? ` (${(drafts[theme.node_id] as Hypothesis).model})` : ''}`
                                : text('templateDraft')}
                              {text('unsaved')}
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
                          {text('refs', { count: theme.questions.length })}
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {theme.questions.map((ref) => (
                            <Button
                              key={ref.question_id}
                              onClick={() => setSelected({ node: theme.node_id, ref })}
                            >
                              {text('ref', { year: ref.year, number: ref.number, page: ref.page })}
                            </Button>
                          ))}
                        </div>
                        {!!theme.omitted_questions && (
                          <p className="mt-2 text-xs text-muted">
                            {text('omittedQuestions', { count: theme.omitted_questions })}
                          </p>
                        )}
                      </details>
                    </li>
                  ))}
                </ul>
                {!!data.omitted_themes && (
                  <p className="text-xs text-muted">
                    {text('omittedThemes', { count: data.omitted_themes })}
                  </p>
                )}
              </section>
            </Card>
          )}
          <p className="text-xs text-muted">{text('limitations')}</p>
        </>
      )}
    </div>
  )
}
