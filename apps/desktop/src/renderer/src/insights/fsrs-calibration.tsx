import { useBrainText } from '../i18n/screens/insights-brain'
import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const reasons = {
  'history-cap': 'fsrsHistCap',
  'insufficient-distinct': 'fsrsDistinct',
  'insufficient-chronological-split': 'fsrsChronology',
  'insufficient-label-support': 'fsrsLabels',
  'available-descriptive': 'fsrsReadyReason'
} as const
const exclusions = {
  invalid_receipt: 'fsrsInvalid',
  missing_predecessor: 'fsrsNoPrior',
  unmeasured_interval: 'fsrsNoInterval',
  interval_mismatch: 'fsrsMismatch',
  short_delay: 'fsrsShort',
  invalid_snapshot: 'fsrsUnreadable'
} as const
type Cohort = {
  cards: number
  correct: number
  first_answered_at: string | null
  last_answered_at: string | null
}
type Metrics = {
  observed_fraction: number
  mean_predicted: number
  brier: number
  log_loss: number
  earlier_prevalence: number
  prevalence_brier: number
  prevalence_log_loss: number
}
type Snapshot = {
  as_of: string
  status: 'abstain' | 'ready-descriptive'
  reason: keyof typeof reasons
  total_review_logs: number
  objective_receipts: number
  unlabelled_review_logs: number
  history_scan_complete: boolean
  eligible_receipts: number | null
  excluded: Record<keyof typeof exclusions, number> | null
  distinct_cards: number | null
  repeat_eligible_receipts: number | null
  earlier: Cohort | null
  heldout: Cohort | null
  metrics: Metrics | null
  fsrs_version: string
  default_weights_sha256: string
  model: 'current-default-curve-on-stored-prior-state'
}
const count = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const finite = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max
const date = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 80 && Number.isFinite(Date.parse(s))
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9
function validCohort(c: Cohort): boolean {
  return (
    !!c &&
    count(c.cards) &&
    count(c.correct) &&
    c.correct <= c.cards &&
    (c.cards === 0
      ? c.first_answered_at === null && c.last_answered_at === null
      : date(c.first_answered_at) &&
        date(c.last_answered_at) &&
        Date.parse(c.first_answered_at) <= Date.parse(c.last_answered_at))
  )
}
function valid(s: Snapshot): boolean {
  if (
    !s ||
    !date(s.as_of) ||
    !Object.keys(reasons).includes(s.reason) ||
    s.model !== 'current-default-curve-on-stored-prior-state' ||
    typeof s.fsrs_version !== 'string' ||
    s.fsrs_version.length > 40 ||
    typeof s.default_weights_sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(s.default_weights_sha256) ||
    !count(s.total_review_logs) ||
    !count(s.objective_receipts) ||
    !count(s.unlabelled_review_logs) ||
    s.unlabelled_review_logs > s.total_review_logs ||
    s.total_review_logs - s.unlabelled_review_logs > s.objective_receipts
  )
    return false
  if (s.history_scan_complete === false)
    return (
      s.status === 'abstain' &&
      s.reason === 'history-cap' &&
      s.eligible_receipts === null &&
      s.excluded === null &&
      s.distinct_cards === null &&
      s.repeat_eligible_receipts === null &&
      s.earlier === null &&
      s.heldout === null &&
      s.metrics === null
    )
  if (
    s.history_scan_complete !== true ||
    !s.excluded ||
    !count(s.eligible_receipts) ||
    !count(s.distinct_cards) ||
    !count(s.repeat_eligible_receipts) ||
    !s.earlier ||
    !s.heldout ||
    !validCohort(s.earlier) ||
    !validCohort(s.heldout) ||
    s.distinct_cards + s.repeat_eligible_receipts !== s.eligible_receipts ||
    s.earlier.cards + s.heldout.cards !== s.distinct_cards ||
    !Object.keys(exclusions).every((key) => count(s.excluded?.[key as keyof typeof exclusions])) ||
    Object.keys(s.excluded).length !== Object.keys(exclusions).length ||
    Object.values(s.excluded).reduce((sum, n) => sum + n, 0) + s.eligible_receipts !==
      s.objective_receipts
  )
    return false
  if (
    s.earlier.last_answered_at &&
    s.heldout.first_answered_at &&
    Date.parse(s.earlier.last_answered_at) >= Date.parse(s.heldout.first_answered_at)
  )
    return false
  if (s.status === 'abstain')
    return s.reason !== 'history-cap' && s.reason !== 'available-descriptive' && s.metrics === null
  if (
    s.status !== 'ready-descriptive' ||
    s.reason !== 'available-descriptive' ||
    !s.metrics ||
    s.distinct_cards < 100 ||
    s.earlier.cards < 70 ||
    s.heldout.cards < 30 ||
    Math.min(
      s.earlier.correct,
      s.earlier.cards - s.earlier.correct,
      s.heldout.correct,
      s.heldout.cards - s.heldout.correct
    ) < 5
  )
    return false
  const m = s.metrics
  return (
    finite(m.observed_fraction, 1) &&
    finite(m.mean_predicted, 1) &&
    finite(m.brier, 1) &&
    finite(m.log_loss, 14) &&
    finite(m.earlier_prevalence, 1) &&
    finite(m.prevalence_brier, 1) &&
    finite(m.prevalence_log_loss, 14) &&
    near(m.observed_fraction, s.heldout.correct / s.heldout.cards) &&
    near(m.earlier_prevalence, s.earlier.correct / s.earlier.cards)
  )
}
function CohortRow({ label, cohort }: { label: string; cohort: Cohort }): React.JSX.Element {
  const t = useBrainText()
  return (
    <div className="rounded border border-line p-2">
      <p className="font-medium">{t('fsrsCohort', { label, count: cohort.cards })}</p>
      <p>
        {t('fsrsCohortCorrect', {
          correct: cohort.correct,
          incorrect: cohort.cards - cohort.correct
        })}
      </p>
      {cohort.first_answered_at && cohort.last_answered_at && (
        <p className="text-xs text-muted">
          {t('fsrsCohortDate', {
            first: cohort.first_answered_at.slice(0, 10),
            last: cohort.last_answered_at.slice(0, 10)
          })}
        </p>
      )}
    </div>
  )
}

export function FsrsCalibration(): React.JSX.Element {
  const t = useBrainText()
  const [data, setData] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    setData(null)
    try {
      const out = await api<Snapshot>('GET', '/review/calibration')
      if (!valid(out)) throw Error('Invalid local diagnostic')
      setData(out)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="space-y-3" role="region" aria-label={t('fsrsTitle')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{t('fsrsTitle')}</h2>
          <p className="text-sm text-muted">{t('fsrsHint')}</p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? t('fsrsRefresh') : t('fsrsLoad')}
        </Button>
      </div>
      <p className="text-xs text-muted">{t('fsrsCaution')}</p>
      {busy && <p role="status">{t('fsrsLoading')}</p>}
      {error && <p role="alert">{t('fsrsError')}</p>}
      {data && (
        <div className="space-y-3 text-sm" aria-live="polite">
          <p className="font-medium">
            {data.status === 'ready-descriptive' ? t('fsrsReady') : t('fsrsAbstain')}:{' '}
            {t(reasons[data.reason])}
          </p>
          <p>
            {t('fsrsLogCounts', {
              logs: data.total_review_logs,
              receipts: data.objective_receipts,
              unlabelled: data.unlabelled_review_logs
            })}
          </p>
          {data.distinct_cards !== null && (
            <p>
              {t('fsrsEligible', {
                eligible: data.eligible_receipts ?? '',
                distinct: data.distinct_cards,
                repeat: data.repeat_eligible_receipts ?? ''
              })}
            </p>
          )}
          {data.excluded && (
            <details>
              <summary className="cursor-pointer font-medium">{t('fsrsExcluded')}</summary>
              <ul className="space-y-1">
                {Object.entries(exclusions).map(([key, label]) => (
                  <li key={key}>
                    {t(label)}: {data.excluded?.[key as keyof typeof exclusions]}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.earlier && data.heldout && (
            <div className="grid gap-2 sm:grid-cols-2">
              <CohortRow label={t('fsrsEarlier')} cohort={data.earlier} />
              <CohortRow label={t('fsrsHeldout')} cohort={data.heldout} />
            </div>
          )}
          {data.metrics && (
            <section
              aria-label={t('fsrsMetrics')}
              className="rounded border border-line p-2 space-y-2"
            >
              <p>
                {t('fsrsObserved', {
                  observed: (data.metrics.observed_fraction * 100).toFixed(1),
                  predicted: (data.metrics.mean_predicted * 100).toFixed(1)
                })}
              </p>
              <div className="grid gap-1 sm:grid-cols-2">
                <div>
                  <p className="font-medium">{t('fsrsDefault')}</p>
                  <p>
                    {t('fsrsLosses', {
                      brier: data.metrics.brier.toFixed(4),
                      loss: data.metrics.log_loss.toFixed(4)
                    })}
                  </p>
                </div>
                <div>
                  <p className="font-medium">{t('fsrsBaseline')}</p>
                  <p>
                    {t('fsrsLosses', {
                      brier: data.metrics.prevalence_brier.toFixed(4),
                      loss: data.metrics.prevalence_log_loss.toFixed(4)
                    })}
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted">{t('fsrsLossHint')}</p>
            </section>
          )}
          <p className="text-xs text-muted">
            {t('fsrsProvenance', { version: data.fsrs_version, date: data.as_of })}
          </p>
        </div>
      )}
    </Card>
  )
}
