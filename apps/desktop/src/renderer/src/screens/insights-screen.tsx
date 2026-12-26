import { useEffect, useState } from 'react'
import {
  getFocusSummary,
  getPyqDrift,
  getTruth,
  type FocusSummary,
  type PyqDrift,
  type Truth
} from '../api/client'
import { ExternalMockImport } from '../insights/external-mock-import'
import { MockCalendar } from '../insights/mock-calendar'
import { ForgettingRisk } from '../insights/forgetting-risk'
import { WeeklyBrainReview } from '../insights/weekly-brain-review'
import { WeeklyRevision } from '../insights/weekly-revision'
import { WeeklyNextFocus } from '../insights/weekly-next-focus'
import { DelayedRetrieval } from '../insights/delayed-retrieval'
import { FsrsCalibration } from '../insights/fsrs-calibration'
import { Personal } from '../insights/personal'
import { RecallCycles } from '../insights/recall-cycles'
import { PyqTrendsCard } from '../insights/pyq-trends'
import { ReviewQueueCard } from '../insights/review-queue'
import { StudyJourney } from '../insights/study-journey'
import { Card } from '../components/ui/card'
import { SCREEN_META } from '../screens'

function DayRow({
  d,
  max
}: {
  d: Truth['weekly']['days'][number]
  max: number
}): React.JSX.Element {
  const w = (h: number): string => `${max > 0 ? Math.round((100 * h) / max) : 0}%`
  return (
    <li data-testid="day-row" className="grid grid-cols-[5rem_1fr_9rem] items-center gap-3 text-sm">
      <span className="text-muted">{d.date.slice(5)}</span>
      <span className="flex flex-col gap-1" aria-hidden>
        <span className="h-2 rounded-full bg-line" style={{ width: w(d.claimed_hours) }} />
        <span className="h-2 rounded-full bg-accent" style={{ width: w(d.verified_hours) }} />
      </span>
      <span>
        {d.claimed_hours} claimed · {d.verified_hours} verified
      </span>
    </li>
  )
}

function RetainedDayRow({
  d,
  max
}: {
  d: Truth['retained']['days'][number]
  max: number
}): React.JSX.Element {
  const w = (m: number): string => `${max > 0 ? Math.round((100 * m) / max) : 0}%`
  return (
    <li
      data-testid="retained-day-row"
      className="grid grid-cols-[5rem_1fr_11rem] items-center gap-3 text-sm"
    >
      <span className="text-muted">{d.date.slice(5)}</span>
      <span className="flex flex-col gap-1" aria-hidden>
        <span className="h-2 rounded-full bg-line" style={{ width: w(d.verified_minutes) }} />
        <span className="h-2 rounded-full bg-accent" style={{ width: w(d.retained_minutes) }} />
      </span>
      <span>
        {d.retained_minutes} retained · {d.verified_minutes} verified min
      </span>
    </li>
  )
}

export function InsightsScreen(): React.JSX.Element {
  const m = SCREEN_META.insights
  const [data, setData] = useState<Truth | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState<FocusSummary | null>(null)
  const [pyq, setPyq] = useState<PyqDrift | null>(null)
  const [driftUnavailable, setDriftUnavailable] = useState(false)
  const [driftLevel, setDriftLevel] = useState<'subject' | 'topic' | 'microtheme'>('subject')

  useEffect(() => {
    let alive = true
    getTruth()
      .then((t) => alive && setData(t))
      .catch(() => alive && setError('Could not load your insights. Is the local service running?'))
    getFocusSummary()
      .then((f) => alive && setFocus(f))
      .catch(() => undefined)
    getPyqDrift()
      .then((drift) => alive && setPyq(drift))
      .catch(() => alive && setDriftUnavailable(true))
    return () => {
      alive = false
    }
  }, [])

  const max = data
    ? Math.max(1, ...data.weekly.days.map((d) => Math.max(d.claimed_hours, d.verified_hours)))
    : 1
  const maxRetained = data
    ? Math.max(
        1,
        ...data.retained.days.map((d) => Math.max(d.verified_minutes, d.retained_minutes))
      )
    : 1

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{m.label}</h1>
        <p className="mt-1 text-muted">{m.description}</p>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {error}
        </div>
      )}

      <WeeklyBrainReview />
      <WeeklyNextFocus />
      <WeeklyRevision />
      <StudyJourney />
      <ReviewQueueCard />
      <DelayedRetrieval />
      <FsrsCalibration />
      <Personal />
      <RecallCycles />
      <ForgettingRisk />
      <ExternalMockImport />
      <MockCalendar />

      <PyqTrendsCard />

      {data && (
        <>
          <Card>
            <section aria-label="Claimed versus verified" className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">Claimed versus verified, last 7 days</h2>
              <p>
                {data.weekly.claimed_hours} h claimed · {data.weekly.verified_hours} h verified
                {data.weekly.verified_share !== null && (
                  <span> · {data.weekly.verified_share}% verified</span>
                )}
              </p>
              <ul className="flex flex-col gap-2">
                {data.weekly.days.map((d) => (
                  <DayRow key={d.date} d={d} max={max} />
                ))}
              </ul>
              <p className="text-xs text-muted">
                Claimed is all focused time. Verified counts only passed source-text checks. Earlier
                results and XP stay in your history, outside verified time.
              </p>
            </section>
          </Card>

          <Card>
            <section aria-label="Verified Retained Minutes" className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">Verified Retained Minutes, last 7 days</h2>
              <p>
                {data.retained.retained_minutes} retained min · {data.retained.verified_minutes}{' '}
                verified min
                {data.retained.retention_share_pct !== null && (
                  <span> · {data.retained.retention_share_pct}% retention</span>
                )}
              </p>
              <p className="text-sm text-muted">
                28-day average: {data.retained.avg_daily_retained_minutes} retained min per day
              </p>
              <ul className="flex flex-col gap-2">
                {data.retained.days.map((d) => (
                  <RetainedDayRow key={d.date} d={d} max={maxRetained} />
                ))}
              </ul>
              <p className="text-xs text-muted">
                Verified Retained Minutes weight passed source-text sessions by their recall-gate
                retention. Failed, skipped, legacy, and practice sessions stay outside this figure.
              </p>
            </section>
          </Card>

          <Card className="flex flex-col gap-3">
            <h2 className="text-xl font-semibold">Calibration</h2>
            <p className="text-xs text-muted">
              Accuracy covers completed source-text checks only. Older unchecked answers, practice
              and unfinished quizzes stay in your history but are not part of this sample.
            </p>
            <table aria-label="Calibration" className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th>Tag</th>
                  <th>Accuracy</th>
                  <th>Expected</th>
                  <th>Answers</th>
                </tr>
              </thead>
              <tbody>
                {data.calibration.map((c) => (
                  <tr key={c.tag}>
                    <td className="font-semibold">{c.tag}</td>
                    <td>
                      {c.enough_data && c.accuracy !== null ? `${c.accuracy}%` : 'Not enough data'}
                    </td>
                    <td>{c.expected}</td>
                    <td>{c.answers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted">
              G = sure, A = 50-50, R = guess. The expected bands help you compare how your
              confidence matched this sample.
            </p>
          </Card>

          <Card>
            <section aria-label="Forgetting risk overview" className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">Forgetting risk overview</h2>
              <p>
                {data.forgetting_risk.below_target} below{' '}
                {data.forgetting_risk.target_retention_pct}% target · {data.forgetting_risk.due_now}{' '}
                due now · {data.forgetting_risk.total_cards} active cards
              </p>
              {data.forgetting_risk.at_risk_nodes.length > 0 ? (
                <table aria-label="At-risk syllabus topics" className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th>Topic</th>
                      <th>Below target</th>
                      <th>Due now</th>
                      <th>Mean retrievability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.forgetting_risk.at_risk_nodes.map((n) => (
                      <tr key={n.node_id ?? n.title}>
                        <td>{n.title}</td>
                        <td>{n.below_target}</td>
                        <td>{n.due_now}</td>
                        <td>
                          {n.mean_retrievability_pct !== null
                            ? `${n.mean_retrievability_pct}%`
                            : 'Unknown'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-muted">
                  No active review cards are below target retention right now.
                </p>
              )}
              <p className="text-xs text-muted">
                Read-only snapshot from active eligible FSRS review cards, not a mastery or exam
                score estimate.
              </p>
            </section>
          </Card>

          <Card className="flex flex-col gap-1">
            <h2 className="text-xl font-semibold">Pace forecast</h2>
            <p>
              {data.forecast.days_left} days left until {data.forecast.exam_date}
              {data.forecast.assumed_exam_date && (
                <span className="text-muted"> (assumed exam date)</span>
              )}
            </p>
            <p>
              {data.forecast.avg_daily_verified_minutes} verified min per day over the last 28 days
            </p>
            <p>
              About {data.forecast.projected_verified_hours} verified hours by then at this pace.
            </p>
          </Card>

          <Card>
            <section aria-label="Focus and doomscroll trend" className="flex flex-col gap-1">
              <h2 className="text-xl font-semibold">Distraction trend, last 14 days</h2>
              {focus?.enabled || focus?.doomscroll_enabled ? (
                <>
                  <p>
                    {focus.totals.study_minutes} min study · {focus.totals.neutral_minutes} min
                    neutral · {focus.totals.distraction_minutes} min distraction (
                    {focus.totals.session_distraction_minutes} min in focus blocks,{' '}
                    {focus.totals.planned_distraction_minutes} min in the planned window)
                  </p>
                  <ul className="flex flex-col gap-1" aria-label="Distraction minutes per day">
                    {focus.days.map((d) => {
                      const max = Math.max(1, ...focus.days.map((x) => x.distraction_minutes))
                      const w = (m: number): string => `${Math.round((100 * m) / max)}%`
                      return (
                        <li
                          key={d.date}
                          className="grid grid-cols-[5rem_1fr_12rem] items-center gap-3 text-sm"
                        >
                          <span className="text-muted">{d.date.slice(5)}</span>
                          <span
                            className="flex h-2 overflow-hidden rounded-full bg-line"
                            aria-hidden
                          >
                            <span
                              className="h-full bg-accent"
                              style={{ width: w(d.session_distraction_minutes) }}
                            />
                            <span
                              className="h-full bg-muted"
                              style={{ width: w(d.planned_distraction_minutes) }}
                            />
                          </span>
                          <span>
                            {d.distraction_minutes} min distraction ·{' '}
                            {d.planned_distraction_minutes} planned
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                  {focus.top_distraction_apps.length > 0 && (
                    <p className="text-sm text-muted">
                      Most distracting apps:{' '}
                      {focus.top_distraction_apps
                        .map((a) => `${a.app} (${a.minutes} min)`)
                        .join(', ')}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">
                  Focus Guard is off. Turn it on in Settings if you want to see where focus blocks
                  go, or turn on the doomscroll detector there to also watch your planned study
                  window.
                </p>
              )}
            </section>
          </Card>

          {driftUnavailable && <p role="status">Local direction comparison unavailable.</p>}
          {pyq && (
            <Card>
              <section aria-label="PYQ weightage versus your time" className="flex flex-col gap-3">
                <h2 className="text-xl font-semibold">
                  Direction check: PYQ sample and study time
                </h2>
                <p className="text-sm text-muted">
                  Local Prelims GS-I sample, not official weightage or a prediction. Stored accepted
                  question tags are structurally matched against the loaded syllabus, not renewed
                  semantic approvals.
                </p>
                <p className="text-sm text-muted">
                  {pyq.evidence.tagged_questions} of {pyq.evidence.eligible_questions} eligible
                  owner-keyed questions tagged across {pyq.evidence.tagged_years} years.{' '}
                  {pyq.evidence.missing_tags} missing or incomplete tags;{' '}
                  {pyq.evidence.readable_rows} readable of {pyq.evidence.local_rows} local rows;{' '}
                  {pyq.evidence.duplicate_locator_rows} duplicate locator rows excluded.
                </p>
                <p className="text-sm text-muted">
                  {pyq.evidence.mapped_minutes} mapped of {pyq.evidence.checked_minutes} checked
                  minutes in the last 28 days ({pyq.evidence.mapped_sessions} of{' '}
                  {pyq.evidence.checked_sessions} completed sessions).{' '}
                  {pyq.evidence.unmapped_minutes} minutes unmapped;{' '}
                  {pyq.evidence.invalid_checked_sessions} invalid receipts excluded.
                </p>
                <p className="text-sm text-muted">
                  Session tags may be automatic or manual; their semantic validity is not rechecked.
                  Study time outside GS-I may serve other goals. This is not a mastery measure or a
                  target plan.
                </p>
                {!pyq.evidence.roster_available && (
                  <p role="status">Current syllabus authority unavailable; no direction alerts.</p>
                )}
                {(pyq.levels ?? []).length > 0 && (
                  <div className="flex gap-2" role="group" aria-label="Direction level">
                    {(
                      [
                        ['subject', 'Subject'],
                        ['topic', 'Topic'],
                        ['microtheme', 'Micro-theme']
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={driftLevel === value}
                        onClick={() => setDriftLevel(value)}
                        className={
                          driftLevel === value
                            ? 'rounded-lg border border-accent px-3 py-1 text-sm font-semibold'
                            : 'rounded-lg border border-line px-3 py-1 text-sm text-muted'
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {(() => {
                  const selected = (pyq.levels ?? []).find((l) => l.level === driftLevel)
                  const alerts = selected ? selected.alerts : pyq.alerts
                  const rows = selected
                    ? selected.rows.map((r) => ({
                        id: r.node_id,
                        title:
                          r.subject_title && selected.level !== 'subject'
                            ? `${r.title} (${r.subject_title})`
                            : r.title,
                        weight_share_pct: r.weight_share_pct,
                        time_share_pct: r.time_share_pct
                      }))
                    : pyq.rows.map((r) => ({ id: r.subject_id, ...r }))
                  const tagged = selected
                    ? selected.evidence.tagged_questions
                    : pyq.evidence.tagged_questions
                  const mapped = selected
                    ? selected.evidence.mapped_minutes
                    : pyq.evidence.mapped_minutes
                  return (
                    <>
                      <p className="text-sm">{selected ? selected.message : pyq.message}</p>
                      {selected && selected.level !== 'subject' && (
                        <p className="text-sm text-muted">
                          {selected.evidence.tagged_questions} of{' '}
                          {selected.evidence.eligible_questions} eligible questions tagged at this
                          level across {selected.evidence.tagged_years} years.{' '}
                          {selected.evidence.mapped_minutes} mapped of{' '}
                          {selected.evidence.checked_minutes} checked minutes at this level; each
                          level abstains on its own evidence.
                        </p>
                      )}
                      {alerts.map((a) => (
                        <p
                          key={'node_id' in a ? a.node_id : a.subject_id}
                          role="alert"
                          className="rounded-lg border border-warning p-2 text-sm"
                        >
                          {a.text}
                        </p>
                      ))}
                      {rows.length > 0 && (
                        <table aria-label="Weightage and time" className="w-full text-sm">
                          <thead>
                            <tr className="text-left text-muted">
                              <th>
                                {driftLevel === 'topic'
                                  ? 'Topic'
                                  : driftLevel === 'microtheme'
                                    ? 'Micro-theme'
                                    : 'Subject'}
                              </th>
                              <th>Share of tagged sample</th>
                              <th>Share of mapped checked time</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.id}>
                                <td>{r.title}</td>
                                <td>{tagged ? `${r.weight_share_pct}%` : 'Unknown'}</td>
                                <td>{mapped ? `${r.time_share_pct}%` : 'Unknown'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {selected && selected.omitted_rows > 0 && (
                        <p className="text-xs text-muted">
                          {selected.omitted_rows} more rows not shown.
                        </p>
                      )}
                    </>
                  )
                })()}
                {pyq.mains && (
                  <section
                    aria-label="Mains marks-weighted direction"
                    className="flex flex-col gap-3"
                  >
                    <h3 className="text-lg font-semibold">
                      Mains direction: tagged marks and study time
                    </h3>
                    <p className="text-sm text-muted">
                      Local Mains sample weighted by marks, not official weightage or a prediction.{' '}
                      {pyq.mains.evidence.tagged_questions} of{' '}
                      {pyq.mains.evidence.eligible_questions} eligible questions tagged across{' '}
                      {pyq.mains.evidence.tagged_years} years; {pyq.mains.evidence.total_marks}{' '}
                      tagged marks; {pyq.mains.evidence.questions_without_marks} questions without
                      usable marks; {pyq.mains.evidence.duplicate_locator_rows} duplicate locator
                      rows excluded. {pyq.mains.evidence.mapped_minutes} mapped of{' '}
                      {pyq.mains.evidence.checked_minutes} checked minutes in the last 28 days.
                    </p>
                    <p className="text-sm">{pyq.mains.message}</p>
                    {pyq.mains.alerts.map((a) => (
                      <p
                        key={a.node_id}
                        role="alert"
                        className="rounded-lg border border-warning p-2 text-sm"
                      >
                        {a.text}
                      </p>
                    ))}
                    {pyq.mains.rows.length > 0 && (
                      <table aria-label="Mains marks and time" className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-muted">
                            <th>Subject</th>
                            <th>Share of tagged marks</th>
                            <th>Share of mapped checked time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pyq.mains.rows.map((r) => (
                            <tr key={r.node_id}>
                              <td>{r.title}</td>
                              <td>
                                {pyq.mains.evidence.total_marks
                                  ? `${r.marks_share_pct}%`
                                  : 'Unknown'}
                              </td>
                              <td>
                                {pyq.mains.evidence.mapped_minutes
                                  ? `${r.time_share_pct}%`
                                  : 'Unknown'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                )}
              </section>
            </Card>
          )}

          <Card className="flex flex-col gap-2">
            <h2 className="text-xl font-semibold">Weekly honesty report</h2>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {data.report.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </section>
  )
}
