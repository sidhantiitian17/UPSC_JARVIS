import { useEffect, useRef, useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
import { ApiError } from '../api/client'
import {
  clearIntention,
  readIntention,
  saveIntention,
  type IntentionSnapshot
} from '../api/intention'
import { Button } from '../components/ui/button'

export function TomorrowIntention(): React.JSX.Element {
  const tx = useTodayText()
  const [snapshot, setSnapshot] = useState<IntentionSnapshot | null>(null)
  const [minutes, setMinutes] = useState('')
  const [subject, setSubject] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [settled, setSettled] = useState<
    null | { key: 'intentionCleared' } | { key: 'intentionSaved'; date: string }
  >(null)
  const [error, setError] = useState<
    '' | 'intentionLoadError' | 'intentionInvalid' | 'intentionChanged' | 'intentionUncertain'
  >('')
  const lock = useRef(false)

  const show = (next: IntentionSnapshot): void => {
    setSnapshot(next)
    setMinutes(String(next.tomorrow?.available_minutes ?? ''))
    setSubject(next.tomorrow?.subject_id ?? '')
  }

  useEffect(() => {
    let active = true
    void readIntention()
      .then((next) => {
        if (active) show(next)
      })
      .catch(() => {
        if (active) setError('intentionLoadError')
      })
    return () => {
      active = false
    }
  }, [refresh])

  const submit = async (action: 'save' | 'clear'): Promise<void> => {
    if (!snapshot || lock.current) return
    const existing = snapshot.tomorrow
    const count = Number(minutes)
    if (action === 'clear' && !existing) return
    if (
      action === 'save' &&
      (!Number.isInteger(count) ||
        count < 60 ||
        count > 960 ||
        count % 15 !== 0 ||
        !snapshot.subjects.some((item) => item.id === subject))
    ) {
      setError('intentionInvalid')
      return
    }
    lock.current = true
    setBusy(true)
    setSettled(null)
    setError('')
    try {
      if (action === 'clear' && existing) {
        show(
          await clearIntention({
            local_date: snapshot.local_date,
            target_date: snapshot.tomorrow_date,
            expected_revision: existing.revision
          })
        )
        setSettled({ key: 'intentionCleared' })
      } else {
        const next = await saveIntention({
          target_date: snapshot.tomorrow_date,
          expected_revision: existing?.revision ?? null,
          available_minutes: count,
          subject_id: subject
        })
        show(next)
        setSettled({ key: 'intentionSaved', date: snapshot.tomorrow_date })
      }
    } catch (err) {
      setSnapshot(null)
      setError(
        err instanceof ApiError && err.status === 409 ? 'intentionChanged' : 'intentionUncertain'
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-label={tx('tomorrowIntention')} className="space-y-3 border-t border-line pt-3">
      <h3 className="font-semibold">{tx('tomorrowIntention')}</h3>
      <p className="text-sm text-muted">{tx('intentionHint')}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tx(error)}
        </p>
      )}
      {!snapshot && !error && <p className="text-sm text-muted">{tx('intentionLoading')}</p>}
      {!snapshot && error && (
        <Button
          onClick={() => {
            setError('')
            setRefresh((value) => value + 1)
          }}
        >
          {tx('intentionReload')}
        </Button>
      )}
      {snapshot && (
        <>
          <p className="text-sm text-muted">
            {tx('intentionFor', { date: snapshot.tomorrow_date })}
          </p>
          <div className="grid gap-2 min-[900px]:grid-cols-2">
            <label className="grid gap-1 text-sm">
              {tx('intentionMinutes')}
              <input
                type="number"
                min={60}
                max={960}
                step={15}
                value={minutes}
                disabled={busy}
                onChange={(event) => {
                  setMinutes(event.target.value)
                  setSettled(null)
                }}
                className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
              />
            </label>
            <label className="grid gap-1 text-sm">
              {tx('intentionSubject')}
              <select
                value={snapshot.subjects.some((item) => item.id === subject) ? subject : ''}
                disabled={busy}
                onChange={(event) => {
                  setSubject(event.target.value)
                  setSettled(null)
                }}
                className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
              >
                <option value="">{tx('intentionChooseSubject')}</option>
                {snapshot.subjects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {snapshot.tomorrow && !snapshot.tomorrow.subject_title && (
            <p className="text-sm text-muted">{tx('intentionSubjectGone')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !snapshot.subjects.length}
              onClick={() => void submit('save')}
            >
              {tx('saveIntention')}
            </Button>
            {snapshot.tomorrow && (
              <Button variant="ghost" disabled={busy} onClick={() => void submit('clear')}>
                {tx('clearIntention')}
              </Button>
            )}
          </div>
        </>
      )}
      {settled && (
        <p role="status" className="text-sm">
          {settled.key === 'intentionSaved'
            ? tx(settled.key, { date: settled.date })
            : tx(settled.key)}
        </p>
      )}
    </section>
  )
}

export function TodayIntention({
  disabled,
  prepareApply
}: {
  disabled: boolean
  prepareApply: () => (availableMinutes: number) => boolean
}): React.JSX.Element | null {
  const tx = useTodayText()
  const [snapshot, setSnapshot] = useState<IntentionSnapshot | null>(null)
  const [status, setStatus] = useState<
    | ''
    | 'intentionCleared'
    | 'todayIntentionChanged'
    | 'intentionCopied'
    | 'intentionKept'
    | 'intentionUnconfirmed'
  >('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const lock = useRef(false)
  useEffect(() => {
    const load = (): void => {
      if (lock.current) return
      const request = ++generation.current
      void readIntention()
        .then((view) => {
          if (request === generation.current) setSnapshot(view)
        })
        .catch(() => {
          if (request === generation.current) setSnapshot(null)
        })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      window.removeEventListener('focus', load)
      // Invalidate any earlier request, not just the initial fetch.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
    }
  }, [])
  const item = snapshot?.today
  const actOn = async (clear: boolean): Promise<void> => {
    if (!snapshot || !item || disabled || lock.current) return
    const apply = prepareApply()
    const request = ++generation.current
    lock.current = true
    setBusy(true)
    setStatus('')
    try {
      const next = clear
        ? await clearIntention({
            local_date: snapshot.local_date,
            target_date: item.target_date,
            expected_revision: item.revision
          })
        : await readIntention()
      if (request !== generation.current) return
      setSnapshot(next)
      if (clear) {
        setStatus('intentionCleared')
      } else if (
        next.local_date !== item.target_date ||
        next.today?.target_date !== item.target_date ||
        next.today.revision !== item.revision
      ) {
        setStatus('todayIntentionChanged')
      } else {
        setStatus(apply(item.available_minutes) ? 'intentionCopied' : 'intentionKept')
      }
    } catch {
      if (request === generation.current) {
        setStatus('intentionUnconfirmed')
        if (clear) setSnapshot(null)
      }
    } finally {
      lock.current = false
      if (request === generation.current) setBusy(false)
    }
  }
  if (!item && !status) return null
  return (
    <section aria-label={tx('savedIntention')} className="space-y-2 border-l-2 border-accent pl-3">
      {item && (
        <>
          <p className="text-sm font-semibold">{tx('savedFor', { date: item.target_date })}</p>
          <p className="text-sm text-muted">
            {tx('intentionSummary', {
              minutes: item.available_minutes,
              subject: item.subject_title ?? tx('subjectGone')
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => void actOn(false)} disabled={disabled || busy}>
              {tx('useAvailability')}
            </Button>
            <Button variant="ghost" onClick={() => void actOn(true)} disabled={disabled || busy}>
              {tx('clearToday')}
            </Button>
          </div>
        </>
      )}
      {status && (
        <p role="status" className="text-sm">
          {tx(status)}
        </p>
      )}
    </section>
  )
}
