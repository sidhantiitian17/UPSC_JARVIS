import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const reasons = {
  'history-cap': 'The local history exceeds the bounded check; no partial metrics were calculated.',
  'insufficient-distinct': 'Not enough distinct eligible cards for a meaningful held-out check.',
  'insufficient-chronological-split':
    'Not enough chronologically separate earlier and later cards.',
  'insufficient-label-support': 'Too few correct or incorrect outcomes in one of the cohorts.',
  'available-descriptive': 'Retrospective held-out description available.'
} as const
const exclusions = {
  invalid_receipt: 'Invalid receipt or chronology',
  missing_predecessor: 'No prior logged review',
  unmeasured_interval: 'No measured interval',
  interval_mismatch: 'Interval inconsistent with prior review',
  short_delay: 'Less than one day',
  invalid_snapshot: 'Unreadable or inconsistent prior state'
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
  return (
    <div className="rounded border border-line p-2">
      <p className="font-medium">
        {label}: {cohort.cards} distinct cards
      </p>
      <p>
        {cohort.correct} objectively correct · {cohort.cards - cohort.correct} incorrect
      </p>
      {cohort.first_answered_at && cohort.last_answered_at && (
        <p className="text-xs text-muted">
          {cohort.first_answered_at.slice(0, 10)} to {cohort.last_answered_at.slice(0, 10)} (UTC)
        </p>
      )}
    </div>
  )
}

export function FsrsCalibration(): React.JSX.Element {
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
    <Card className="space-y-3" role="region" aria-label="FSRS calibration readiness">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">FSRS calibration readiness</h2>
          <p className="text-sm text-muted">
            Check the current default retrieval curve against your recorded delayed responses.
          </p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? 'Refresh calibration check' : 'Check local calibration readiness'}
        </Button>
      </div>
      <p className="text-xs text-muted">
        Local retrospective evidence only. No training, personal parameter changes, or live
        predictions guaranteed.
      </p>
      {busy && <p role="status">Reading local receipt history…</p>}
      {error && (
        <p role="alert">
          Could not verify the calibration snapshot. Retry after reopening the local engine.
        </p>
      )}
      {data && (
        <div className="space-y-3 text-sm" aria-live="polite">
          <p className="font-medium">
            {data.status === 'ready-descriptive'
              ? 'Descriptive check available'
              : 'Abstaining from metrics'}
            : {reasons[data.reason]}
          </p>
          <p>
            {data.total_review_logs} logged reviews · {data.objective_receipts} objective receipts ·{' '}
            {data.unlabelled_review_logs} unlabelled reviews.
          </p>
          {data.distinct_cards !== null && (
            <p>
              {data.eligible_receipts} eligible delayed receipts · {data.distinct_cards} distinct
              cards · {data.repeat_eligible_receipts} additional eligible repeats excluded from
              cohorts.
            </p>
          )}
          {data.excluded && (
            <details>
              <summary className="cursor-pointer font-medium">
                Why objective receipts were excluded
              </summary>
              <ul className="space-y-1">
                {Object.entries(exclusions).map(([key, label]) => (
                  <li key={key}>
                    {label}: {data.excluded?.[key as keyof typeof exclusions]}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.earlier && data.heldout && (
            <div className="grid gap-2 sm:grid-cols-2">
              <CohortRow label="Earlier cohort" cohort={data.earlier} />
              <CohortRow label="Later held-out cohort" cohort={data.heldout} />
            </div>
          )}
          {data.metrics && (
            <section
              aria-label="Descriptive held-out metrics"
              className="rounded border border-line p-2 space-y-2"
            >
              <p>
                Held-out objective correctness: {(data.metrics.observed_fraction * 100).toFixed(1)}
                %; mean default-curve probability: {(data.metrics.mean_predicted * 100).toFixed(1)}
                %.
              </p>
              <div className="grid gap-1 sm:grid-cols-2">
                <div>
                  <p className="font-medium">Current default curve</p>
                  <p>
                    Brier {data.metrics.brier.toFixed(4)} · log loss{' '}
                    {data.metrics.log_loss.toFixed(4)}
                  </p>
                </div>
                <div>
                  <p className="font-medium">Earlier-prevalence baseline</p>
                  <p>
                    Brier {data.metrics.prevalence_brier.toFixed(4)} · log loss{' '}
                    {data.metrics.prevalence_log_loss.toFixed(4)}
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted">
                Lower losses are better for these observed labels. They do not measure mastery or
                exam performance.
              </p>
            </section>
          )}
          <p className="text-xs text-muted">
            FSRS {data.fsrs_version}; snapshot {data.as_of}. One earliest eligible receipt per card;
            70/30 chronological split, ties in the later cohort. Requires 100 cards, 70 earlier, 30
            later, ≥5 correct and incorrect in each. Missing early histories, historical model
            versions and off-app exposure cannot be reconstructed. This is not a prospective or
            sealed evaluation.
          </p>
        </div>
      )}
    </Card>
  )
}
