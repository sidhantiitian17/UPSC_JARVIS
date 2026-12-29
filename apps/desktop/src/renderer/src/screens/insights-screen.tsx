import { useInsightsText } from '../i18n/screens/insights'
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

function DayRow({
  d,
  max
}: {
  d: Truth['weekly']['days'][number]
  max: number
}): React.JSX.Element {
  const t = useInsightsText()
  const w = (h: number): string => `${max > 0 ? Math.round((100 * h) / max) : 0}%`
  return (
    <li data-testid="day-row" className="grid grid-cols-[5rem_1fr_9rem] items-center gap-3 text-sm">
      <span className="text-muted">{d.date.slice(5)}</span>
      <span className="flex flex-col gap-1" aria-hidden>
        <span className="h-2 rounded-full bg-line" style={{ width: w(d.claimed_hours) }} />
        <span className="h-2 rounded-full bg-accent" style={{ width: w(d.verified_hours) }} />
      </span>
      <span>{t('dayCount', { claimed: d.claimed_hours, verified: d.verified_hours })}</span>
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
  const t = useInsightsText()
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
        {t('retainedDay', { retained: d.retained_minutes, verified: d.verified_minutes })}
      </span>
    </li>
  )
}

export function InsightsScreen(): React.JSX.Element {
  const t = useInsightsText()
  const [data, setData] = useState<Truth | null>(null)
  const [error, setError] = useState<boolean>(false)
  const [focus, setFocus] = useState<FocusSummary | null>(null)
  const [pyq, setPyq] = useState<PyqDrift | null>(null)
  const [driftUnavailable, setDriftUnavailable] = useState(false)
  const [driftLevel, setDriftLevel] = useState<'subject' | 'topic' | 'microtheme'>('subject')

  useEffect(() => {
    let alive = true
    getTruth()
      .then((t) => alive && setData(t))
      .catch(() => alive && setError(true))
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
        <h1 className="text-3xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-muted">{t('description')}</p>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {t('loadError')}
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
            <section aria-label={t('claimed')} className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">{t('claimedHeading')}</h2>
              <p>
                {t('claimedTotals', {
                  claimed: data.weekly.claimed_hours,
                  verified: data.weekly.verified_hours
                })}
                {data.weekly.verified_share !== null && (
                  <span> {t('claimedPct', { pct: data.weekly.verified_share })}</span>
                )}
              </p>
              <ul className="flex flex-col gap-2">
                {data.weekly.days.map((d) => (
                  <DayRow key={d.date} d={d} max={max} />
                ))}
              </ul>
              <p className="text-xs text-muted">{t('claimedHint')}</p>
            </section>
          </Card>

          <Card>
            <section aria-label={t('retained')} className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">{t('retainedHeading')}</h2>
              <p>
                {t('retainedTotals', {
                  retained: data.retained.retained_minutes,
                  verified: data.retained.verified_minutes
                })}
                {data.retained.retention_share_pct !== null && (
                  <span> {t('retentionPct', { pct: data.retained.retention_share_pct })}</span>
                )}
              </p>
              <p className="text-sm text-muted">
                {t('retainedAvg', { avg: data.retained.avg_daily_retained_minutes })}
              </p>
              <ul className="flex flex-col gap-2">
                {data.retained.days.map((d) => (
                  <RetainedDayRow key={d.date} d={d} max={maxRetained} />
                ))}
              </ul>
              <p className="text-xs text-muted">{t('retainedHint')}</p>
            </section>
          </Card>

          <Card className="flex flex-col gap-3">
            <h2 className="text-xl font-semibold">{t('calibration')}</h2>
            <p className="text-xs text-muted">{t('calibrationHint')}</p>
            <table aria-label={t('calibration')} className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th>{t('tag')}</th>
                  <th>{t('accuracy')}</th>
                  <th>{t('expected')}</th>
                  <th>{t('answers')}</th>
                </tr>
              </thead>
              <tbody>
                {data.calibration.map((c) => (
                  <tr key={c.tag}>
                    <td className="font-semibold">{c.tag}</td>
                    <td>
                      {c.enough_data && c.accuracy !== null ? `${c.accuracy}%` : t('notEnough')}
                    </td>
                    <td>{c.expected}</td>
                    <td>{c.answers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted">{t('calibrationLegend')}</p>
          </Card>

          <Card>
            <section aria-label={t('riskOverview')} className="flex flex-col gap-3">
              <h2 className="text-xl font-semibold">{t('riskOverview')}</h2>
              <p>
                {t('riskTotals', {
                  below: data.forgetting_risk.below_target,
                  target: data.forgetting_risk.target_retention_pct,
                  due: data.forgetting_risk.due_now,
                  cards: data.forgetting_risk.total_cards
                })}
              </p>
              {data.forgetting_risk.at_risk_nodes.length > 0 ? (
                <table aria-label={t('riskTable')} className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th>{t('topic')}</th>
                      <th>{t('belowTarget')}</th>
                      <th>{t('dueNow')}</th>
                      <th>{t('meanRetrievable')}</th>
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
                            : t('unknown')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-muted">{t('riskNoActive')}</p>
              )}
              <p className="text-xs text-muted">{t('riskHint')}</p>
            </section>
          </Card>

          <Card className="flex flex-col gap-1">
            <h2 className="text-xl font-semibold">{t('paceHeading')}</h2>
            <p>
              {t('paceDate', { days: data.forecast.days_left, date: data.forecast.exam_date })}
              {data.forecast.assumed_exam_date && (
                <span className="text-muted"> {t('assumedDate')}</span>
              )}
            </p>
            <p>{t('paceAvg', { avg: data.forecast.avg_daily_verified_minutes })}</p>
            <p>{t('paceProjection', { hours: data.forecast.projected_verified_hours })}</p>
          </Card>

          <Card>
            <section aria-label={t('focusTrend')} className="flex flex-col gap-1">
              <h2 className="text-xl font-semibold">{t('focusHeading')}</h2>
              {focus?.enabled || focus?.doomscroll_enabled ? (
                <>
                  <p>
                    {t('focusTotals', {
                      study: focus.totals.study_minutes,
                      neutral: focus.totals.neutral_minutes,
                      distraction: focus.totals.distraction_minutes,
                      session: focus.totals.session_distraction_minutes,
                      planned: focus.totals.planned_distraction_minutes
                    })}
                  </p>
                  <ul className="flex flex-col gap-1" aria-label={t('focusDaily')}>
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
                            {t('focusDay', {
                              distraction: d.distraction_minutes,
                              planned: d.planned_distraction_minutes
                            })}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                  {focus.top_distraction_apps.length > 0 && (
                    <p className="text-sm text-muted">
                      {t('focusApps', {
                        apps: focus.top_distraction_apps
                          .map((a) => t('focusApp', { app: a.app, minutes: a.minutes }))
                          .join(', ')
                      })}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">{t('focusOff')}</p>
              )}
            </section>
          </Card>

          {driftUnavailable && <p role="status">{t('directionUnavailable')}</p>}
          {pyq && (
            <Card>
              <section aria-label={t('directionAria')} className="flex flex-col gap-3">
                <h2 className="text-xl font-semibold">{t('directionHeading')}</h2>
                <p className="text-sm text-muted">{t('directionCaution')}</p>
                <p className="text-sm text-muted">
                  {t('directionCounts', {
                    tagged: pyq.evidence.tagged_questions,
                    eligible: pyq.evidence.eligible_questions,
                    years: pyq.evidence.tagged_years,
                    missing: pyq.evidence.missing_tags,
                    readable: pyq.evidence.readable_rows,
                    local: pyq.evidence.local_rows,
                    duplicates: pyq.evidence.duplicate_locator_rows
                  })}
                </p>
                <p className="text-sm text-muted">
                  {t('directionMapping', {
                    mapped: pyq.evidence.mapped_minutes,
                    checked: pyq.evidence.checked_minutes,
                    mappedSessions: pyq.evidence.mapped_sessions,
                    checkedSessions: pyq.evidence.checked_sessions,
                    unmapped: pyq.evidence.unmapped_minutes,
                    invalid: pyq.evidence.invalid_checked_sessions
                  })}
                </p>
                <p className="text-sm text-muted">{t('directionValidity')}</p>
                {!pyq.evidence.roster_available && <p role="status">{t('directionNoRoster')}</p>}
                {(pyq.levels ?? []).length > 0 && (
                  <div className="flex gap-2" role="group" aria-label={t('directionLevel')}>
                    {(
                      [
                        ['subject', 'subject'],
                        ['topic', 'topic'],
                        ['microtheme', 'microtheme']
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
                        {t(label)}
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
                          {t('directionLevelEvidence', {
                            tagged: selected.evidence.tagged_questions,
                            eligible: selected.evidence.eligible_questions,
                            years: selected.evidence.tagged_years,
                            mapped: selected.evidence.mapped_minutes,
                            checked: selected.evidence.checked_minutes
                          })}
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
                        <table aria-label={t('directionTable')} className="w-full text-sm">
                          <thead>
                            <tr className="text-left text-muted">
                              <th>
                                {driftLevel === 'topic'
                                  ? t('topic')
                                  : driftLevel === 'microtheme'
                                    ? t('microtheme')
                                    : t('subject')}
                              </th>
                              <th>{t('sampleShare')}</th>
                              <th>{t('timeShare')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.id}>
                                <td>{r.title}</td>
                                <td>{tagged ? `${r.weight_share_pct}%` : t('unknown')}</td>
                                <td>{mapped ? `${r.time_share_pct}%` : t('unknown')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {selected && selected.omitted_rows > 0 && (
                        <p className="text-xs text-muted">
                          {t('directionOmitted', { count: selected.omitted_rows })}
                        </p>
                      )}
                    </>
                  )
                })()}
                {pyq.mains && (
                  <section aria-label={t('mainsDirectionAria')} className="flex flex-col gap-3">
                    <h3 className="text-lg font-semibold">{t('mainsDirectionHeading')}</h3>
                    <p className="text-sm text-muted">
                      {t('mainsDirectionEvidence', {
                        tagged: pyq.mains.evidence.tagged_questions,
                        eligible: pyq.mains.evidence.eligible_questions,
                        years: pyq.mains.evidence.tagged_years,
                        total: pyq.mains.evidence.total_marks,
                        without: pyq.mains.evidence.questions_without_marks,
                        duplicates: pyq.mains.evidence.duplicate_locator_rows,
                        mapped: pyq.mains.evidence.mapped_minutes,
                        checked: pyq.mains.evidence.checked_minutes
                      })}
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
                      <table aria-label={t('mainsTable')} className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-muted">
                            <th>{t('subject')}</th>
                            <th>{t('marksShare')}</th>
                            <th>{t('timeShare')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pyq.mains.rows.map((r) => (
                            <tr key={r.node_id}>
                              <td>{r.title}</td>
                              <td>
                                {pyq.mains.evidence.total_marks
                                  ? `${r.marks_share_pct}%`
                                  : t('unknown')}
                              </td>
                              <td>
                                {pyq.mains.evidence.mapped_minutes
                                  ? `${r.time_share_pct}%`
                                  : t('unknown')}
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
            <h2 className="text-xl font-semibold">{t('honesty')}</h2>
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
