import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ackRestDay,
  getAwaitingGate,
  getGuard,
  getProgress,
  getToday,
  setBadDay,
  type GameProgress,
  type GuardStatus,
  type TodayDashboard
} from '../api/client'
import { EmptyState } from '../components/empty-state'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { PlanCard } from '../planner/plan-card'
import { TopicCalendar } from '../planner/topic-calendar'
import { StartDelayCard } from '../planner/start-delay-card'
import { MultidayRecoveryCard } from '../planner/multiday-recovery-card'
import { TopicRecoveryPanel } from '../planner/topic-recovery-panel'
import { RecoveryCard } from '../planner/recovery-card'
import { HorizonCard } from '../planner/horizon-card'
import { NextStudyCard } from '../planner/next-study-card'
import { ReviewSession } from '../review/review-session'
import { PhoneRevisionExportPanel } from '../review/phone-revision-export-panel'
import { localStudyDay } from '../today/daily-coach'
import { DailyCoachCard } from '../today/daily-coach-card'
import { ShutdownRitual } from '../today/shutdown-ritual'
import { EveningPreview } from '../today/evening-preview'
import { StartRitual } from '../today/start-ritual'
import { StudyDesk } from '../today/study-desk'
import { UpscNoticeCard } from '../today/upsc-notice-card'
import { LectureFeed } from '../lecture/lecture-feed'
import { useModsProfile } from '../mods/use-mods-profile'
import { useLocale } from '../i18n/locale-context'
import { BreakControls } from '../timer/break-controls'

function cellShade(minutes: number): string {
  if (minutes <= 0) return 'bg-surface-2'
  if (minutes < 30) return 'bg-accent/30'
  if (minutes < 60) return 'bg-accent/60'
  return 'bg-accent'
}

function Heatmap({ days }: { days: TodayDashboard['heatmap'] }): React.JSX.Element {
  return (
    <div
      role="img"
      aria-label="Verified minutes per day, last 12 weeks"
      className="grid grid-flow-col grid-rows-7 gap-1"
    >
      {days.map((d) => (
        <span
          key={d.date}
          data-cell
          title={`${d.date}: ${d.minutes} min verified`}
          className={`h-3 w-3 rounded-sm ${cellShade(d.minutes)}`}
        />
      ))}
    </div>
  )
}

function ProgressCard({ g }: { g: GameProgress }): React.JSX.Element {
  const span = g.xp_into_level + g.xp_to_next_level
  const pct = span > 0 ? Math.round((100 * g.xp_into_level) / span) : 0
  const remaining = Math.max(0, g.today_goal - g.today_minutes)
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">Level {g.level}</h2>
      <p>{g.xp_total} XP</p>
      {(g.xp_spent ?? 0) > 0 && (
        <p className="text-xs text-muted">{g.xp_spent} XP used for Focus overrides.</p>
      )}
      {(g.legacy_xp_total ?? 0) > 0 && (
        <p className="text-xs text-muted">
          {(g.xp_spent ?? 0) > 0 ? 'Before Focus overrides:' : 'Includes'} {g.legacy_xp_total}{' '}
          recorded historical XP. Only source-checked passes count toward verified minutes and the
          current streak.
        </p>
      )}
      <div
        role="progressbar"
        aria-label={`XP to level ${g.level + 1}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 overflow-hidden rounded-full bg-surface-2"
      >
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm text-muted">
        {g.xp_to_next_level} XP to level {g.level + 1}
      </p>
      <p>
        {g.streak}-day streak
        {g.freezes > 0 && (
          <span className="text-muted">
            {' '}
            · {g.freezes} streak {g.freezes === 1 ? 'freeze' : 'freezes'}
          </span>
        )}
      </p>
      <p className="text-sm">
        {g.today_minutes} of {g.today_goal} min today
        {g.at_risk && remaining > 0 && <span> · {remaining} more min keeps your streak going</span>}
      </p>
      {g.comeback.active && (
        <p className="rounded-lg border border-line p-2 text-sm">
          Comeback quest: {g.comeback.days_done} of {g.comeback.days_needed} goal days. Reach your
          daily goal {g.comeback.days_needed - g.comeback.days_done} more time(s) in a row to win
          your streak back.
        </p>
      )}
      <p className="text-xs text-muted">New XP comes from scored source-text recall.</p>
    </Card>
  )
}

function GuardCard({
  g,
  onToggle,
  onAckRestDay,
  restError
}: {
  g: GuardStatus
  onToggle: (active: boolean) => void
  onAckRestDay: () => void
  restError?: string | null
}): React.JSX.Element {
  return (
    <Card className="flex flex-col items-start gap-2">
      {g.messages.map((m) => (
        <p key={m} role="status">
          {m}
        </p>
      ))}
      {g.rest_day.today_is_rest_day && (
        <p role="status">
          Today is your rest day. No catch-up work will be added for it; rest is part of the plan.
        </p>
      )}
      {g.rest_day.suggested &&
        (g.rest_day.acknowledged ? (
          <p role="status">
            Rest day planned for tomorrow ({g.rest_day.suggested_for}). No catch-up work will be
            added for it.
          </p>
        ) : (
          <>
            <p role="status">{g.rest_day.note}</p>
            {restError && (
              <p role="alert" className="text-sm text-danger">
                {restError}
              </p>
            )}
            <Button onClick={onAckRestDay}>Plan a rest day tomorrow</Button>
          </>
        ))}
      {g.bad_day.today_active ? (
        <>
          <p>Bad-day mode is on for today. {g.bad_day.note}</p>
          {(g.bad_day.cards_required ?? 0) > 0 && (
            <p>
              Review cards today: {g.bad_day.cards_done} of {g.bad_day.cards_required}
            </p>
          )}
          <Button onClick={() => onToggle(false)}>Back to the normal goal</Button>
        </>
      ) : (
        <Button onClick={() => onToggle(true)} aria-label="Having a rough day? Use bad-day mode">
          Having a rough day?
        </Button>
      )}
      <BreakControls />
    </Card>
  )
}

export function TodayScreen(): React.JSX.Element {
  const { locale, t } = useLocale()
  const navigate = useNavigate()
  const gate = useGate()
  const { profile } = useModsProfile()
  const [dashboard, setDashboard] = useState<{ key: string; data: TodayDashboard | null } | null>(
    null
  )
  const [game, setGame] = useState<GameProgress | null>(null)
  const [guard, setGuard] = useState<GuardStatus | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [reloads, setReloads] = useState(0)
  const [resumingGate, setResumingGate] = useState(false)
  const [resumeError, setResumeError] = useState<string | null>(null)
  const [restError, setRestError] = useState<string | null>(null)

  const [studyDay, setStudyDay] = useState(() => localStudyDay(new Date()))
  useEffect(() => {
    const refreshDay = (): void => setStudyDay(localStudyDay(new Date()))
    const timer = window.setInterval(refreshDay, 30_000)
    document.addEventListener('visibilitychange', refreshDay)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshDay)
    }
  }, [])

  const dashboardKey = `${studyDay}:${reloads}:${gate.gateRevision}`
  // undefined means the current request is in flight, not an empty schedule.
  const data = dashboard?.key === dashboardKey ? dashboard.data : undefined
  useEffect(() => {
    let alive = true
    getToday()
      .then((d) => alive && setDashboard({ key: dashboardKey, data: d }))
      .catch(() => alive && setDashboard({ key: dashboardKey, data: null }))
    getProgress()
      .then((g) => alive && setGame(g))
      .catch(() => undefined)
    getGuard()
      .then((g) => alive && setGuard(g))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [dashboardKey])

  if (reviewing)
    return (
      <ReviewSession
        onClose={() => {
          setReviewing(false)
          setReloads((n) => n + 1)
        }}
      />
    )

  const dueToday = data?.review_eligible_today ?? 0
  const waiting = data?.awaiting_gate_session_id ?? null
  const next = data?.next_block ?? null
  const resumeGate = async (): Promise<void> => {
    setResumingGate(true)
    setResumeError(null)
    try {
      const session = await getAwaitingGate()
      if (!session || session.id !== waiting) {
        setReloads((n) => n + 1)
        return
      }
      gate.openGate({ sessionId: session.id, documentId: session.document_id })
    } catch {
      setResumeError('Could not load the pending gate. Check the local engine and try again.')
    } finally {
      setResumingGate(false)
    }
  }
  // Exactly one primary action: finish the gate, else review, else read, else start.
  const primary = waiting ? 'gate' : dueToday > 0 ? 'review' : next ? 'read' : 'start'

  const variant = (id: string): 'primary' | undefined => (primary === id ? 'primary' : undefined)
  const hasReadingWork = waiting !== null || dueToday > 0 || next !== null

  // Stable keyed DOM order, including keyboard and screen-reader order. Gate/guard
  // stay above this list; no optional action gains additional authority.
  const optionalCards = [
    <Fragment key="progress">{game && <ProgressCard g={game} />}</Fragment>,
    <Fragment key="coach">
      <DailyCoachCard
        metricsDay={data?.heatmap.at(-1)?.date ?? null}
        metrics={
          data
            ? {
                waiting: waiting !== null,
                eligible: dueToday,
                verified: data.verified_minutes_today
              }
            : null
        }
      />
    </Fragment>,
    <Fragment key="plan">
      <PlanCard
        onReview={data && waiting === null ? () => setReviewing(true) : undefined}
        onRead={() => navigate('/study')}
      />
    </Fragment>,
    <Fragment key="next-study">
      <NextStudyCard />
    </Fragment>,
    <Fragment key="topic-calendar">
      <TopicCalendar />
    </Fragment>,
    <Fragment key="start-delay">
      <StartDelayCard />
    </Fragment>,
    <Fragment key="horizon">
      <HorizonCard />
    </Fragment>,
    <Fragment key="recovery">
      <RecoveryCard />
    </Fragment>,
    <Fragment key="multiday-recovery">
      <MultidayRecoveryCard />
      <TopicRecoveryPanel />
    </Fragment>,
    <Fragment key="ritual">{data && waiting === null && <StartRitual />}</Fragment>,
    <Fragment key="evening">
      {data && waiting === null && (
        <>
          <EveningPreview onReview={() => setReviewing(true)} />
          <ShutdownRitual />
        </>
      )}
    </Fragment>,
    <Fragment key="loading">
      {data === undefined && (
        <p role="status" lang={locale} className="text-sm text-muted">
          {t('todayLoading')}
        </p>
      )}
    </Fragment>,
    <Fragment key="error">
      {data === null && (
        <Card className="flex flex-col items-start gap-3">
          <p role="alert">
            Could not load the study dashboard. Check the local engine and try again.
          </p>
          <Button lang={locale} variant="primary" onClick={() => setReloads((n) => n + 1)}>
            {t('todayRetry')}
          </Button>
        </Card>
      )}
    </Fragment>,
    <Fragment key="verified">
      {data && (
        <Card className="flex flex-col gap-2">
          <h2 lang={locale} className="text-xl font-semibold">
            {t('verifiedMinutes')}
          </h2>
          <p>{data.verified_minutes_today} min verified today</p>
          <p>{data.verified_minutes_week} min verified this week</p>
          <p className="text-xs text-muted">
            Only focused minutes whose session passed the recall gate are counted.
          </p>
          <Heatmap days={data.heatmap} />
        </Card>
      )}
    </Fragment>,
    <Fragment key="review">
      {dueToday > 0 && (
        <Card className="flex flex-col items-start gap-3">
          <h2 lang={locale} className="text-xl font-semibold">
            {t('review')}
          </h2>
          <p>
            {data!.due_cards} cards due · {dueToday} eligible now · {data!.review_remaining_today}{' '}
            distinct-card slots left today
          </p>
          <Button lang={locale} variant={variant('review')} onClick={() => setReviewing(true)}>
            {t('startReview')}
          </Button>
        </Card>
      )}
    </Fragment>,
    <Fragment key="phone-export">
      <PhoneRevisionExportPanel />
    </Fragment>,
    <Fragment key="next">
      {next && (
        <Card className="flex flex-col items-start gap-3">
          <h2 lang={locale} className="text-xl font-semibold">
            {t('nextBlock')}
          </h2>
          <p>
            {next.title}, page {next.page}
          </p>
          <Button
            lang={locale}
            variant={variant('read')}
            onClick={() => gate.requestReader({ documentId: next.document_id, page: next.page })}
          >
            {t('continueReading')}
          </Button>
        </Card>
      )}
    </Fragment>,
    <Fragment key="empty">
      {data && !hasReadingWork && (
        <EmptyState
          lang={locale}
          title={t('emptyToday')}
          body={t('emptyTodayBody')}
          action={
            <Button lang={locale} variant={variant('start')} onClick={() => navigate('/study')}>
              {t('startStudying')}
            </Button>
          }
        />
      )}
    </Fragment>
  ]
  const preferred =
    profile.today_priority === 'plan-first'
      ? 'plan'
      : profile.today_priority === 'review-first' && dueToday > 0
        ? 'review'
        : null
  const orderedCards = preferred
    ? [
        ...optionalCards.filter((item) => item.key === preferred),
        ...optionalCards.filter((item) => item.key !== preferred)
      ]
    : optionalCards

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header>
        <h1 lang={locale} className="text-3xl font-semibold tracking-tight">
          {t('navToday')}
        </h1>
        <p lang={locale} className="mt-1 text-muted">
          {t('todayDescription')}
        </p>
      </header>

      {waiting !== null && (
        <Card className="flex flex-col items-start gap-3">
          <p lang={locale}>{t('gateWaiting')}</p>
          {resumeError && (
            <p role="alert" className="text-sm text-danger">
              {resumeError}
            </p>
          )}
          {resumingGate && (
            <p role="status" lang={locale} className="text-sm text-muted">
              {t('gateLoading')}
            </p>
          )}
          <Button
            lang={locale}
            variant={variant('gate')}
            onClick={resumeGate}
            disabled={resumingGate}
          >
            {t('finishGate')}
          </Button>
        </Card>
      )}

      {guard && (
        <GuardCard
          g={guard}
          restError={restError}
          onAckRestDay={async () => {
            try {
              setGuard(await ackRestDay())
              setRestError(null)
            } catch {
              setRestError('Your rest day was not saved. Please try again.')
            }
          }}
          onToggle={async (active) => {
            try {
              setGuard(await setBadDay(active))
              setReloads((n) => n + 1)
            } catch {
              /* keep the card as it was; the next refresh shows the real state */
            }
          }}
        />
      )}

      {orderedCards}

      <UpscNoticeCard />
      <StudyDesk />
      <LectureFeed />
    </section>
  )
}
