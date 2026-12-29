import { useTopperCopy } from '../i18n/screens/topper-method'
import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { problem } from './problem'
import { MethodLabel, PATH, StepOrigin, field, type Method } from './topper-method-shared'

type Schemas = components['schemas']
type Sheet = Schemas['MethodSheet']
type Tick = Sheet['ticks'][string]
type Check = Schemas['MethodCheck']
type Choice = { key: string; prompt: string; date?: string }

const TICKS: [Tick, string][] = [
  ['done', 'Done'],
  ['partly', 'Partly'],
  ['missed', 'Missed']
]
const FOUND: Record<Check['findings'][number]['result'], string> = {
  met: 'AI: found here.',
  partly: 'AI: partly here.',
  not_found: 'AI: not found.',
  no_proof: 'AI could not show where.',
  no_reply: 'AI said nothing about this step.'
}
const gone = (e: unknown): string =>
  e instanceof ApiError && e.status === 404
    ? 'This answer or method was deleted. Go back and choose again.'
    : problem(e)

/** Chooses one submitted answer and shows it beside the method's steps. */
export function MethodSheet({
  method,
  onClose
}: {
  method: Method
  onClose: () => void
}): React.JSX.Element {
  const { text: copy, message } = useTopperCopy()
  const [choices, setChoices] = useState<Choice[] | null>(null)
  const [chosen, setChosen] = useState('')
  const [error, setError] = useState('')
  const ids = useId()
  useEffect(() => {
    let current = true
    Promise.all([
      api<Schemas['MainsAttemptSummary'][]>('GET', '/mains/attempts'),
      api<Schemas['EvaluationList']>('GET', '/mains/evaluations/essays')
    ]).then(
      ([attempts, { essays }]) => {
        if (!current) return
        setChoices([
          ...attempts
            .filter((a) => a.status === 'submitted')
            .map((a) => ({
              key: `attempt/${a.id}`,
              date: new Date(a.started_ms).toLocaleDateString(),
              prompt: a.prompt.slice(0, 90)
            })),
          ...essays.map((e) => ({ key: `essay/${e.id}`, prompt: e.prompt.slice(0, 90) }))
        ])
      },
      (e) => current && setError(problem(e))
    )
    return () => {
      current = false
    }
  }, [])
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button onClick={onClose}>{copy('back')}</Button>
      </div>
      <MethodLabel method={method} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {message(error)}
        </p>
      )}
      {!choices && !error && <p className="text-sm text-muted">{copy('loadingAnswers')}</p>}
      {choices?.length === 0 && <p className="text-sm">{copy('noAnswers')}</p>}
      {choices && choices.length > 0 && (
        <label htmlFor={`${ids}-answer`} className="text-sm font-semibold">
          {copy('answer')}
          <select
            id={`${ids}-answer`}
            className={`${field} mt-1 font-normal`}
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">{copy('chooseAnswer')}</option>
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.date
                  ? copy('dateChoice', { date: c.date, prompt: c.prompt })
                  : copy('essayChoice', { prompt: c.prompt })}
              </option>
            ))}
          </select>
        </label>
      )}
      {chosen && <Ticks key={chosen} path={`${PATH}/${method.id}/answers/${chosen}`} />}
    </div>
  )
}

function Ticks({ path }: { path: string }): React.JSX.Element {
  const { text: copy, message } = useTopperCopy()
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [check, setCheck] = useState<Check | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const saving = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    alive.current = true
    api<Sheet>('GET', path).then(
      (next) => alive.current && setSheet(next),
      (e) => alive.current && setError(gone(e))
    )
    return () => {
      alive.current = false
    }
  }, [path])

  const tick = (step: number, state: Tick | null): void => {
    setError('')
    setSheet((now) => {
      if (!now) return now
      const ticks = { ...now.ticks }
      if (state) ticks[step] = state
      else delete ticks[step]
      return { ...now, ticks }
    })
    // One at a time, so the last press is also the last one saved.
    saving.current = saving.current.then(async () => {
      try {
        await api('PUT', `${path}/steps/${step}`, { state })
      } catch (e) {
        const saved = await api<Sheet>('GET', path).catch(() => null)
        if (!alive.current) return
        if (saved) setSheet(saved)
        setError(`That tick was not saved. ${gone(e)}`)
      }
    })
  }
  const ask = async (): Promise<void> => {
    setAsking(true)
    setError('')
    try {
      const found = await api<Check>('POST', `${path}/check`)
      if (alive.current) setCheck(found)
    } catch (e) {
      if (alive.current) setError(gone(e))
    } finally {
      if (alive.current) setAsking(false)
    }
  }

  const alert = error && (
    <p role="alert" className="text-sm text-danger">
      {message(error)}
    </p>
  )
  if (!sheet) return alert || <p className="text-sm text-muted">{copy('opening')}</p>
  const { steps } = sheet.method
  const given = Object.values(sheet.ticks)
  const counts = TICKS.map(([id]) => {
    const n = given.filter((t) => t === id).length
    return n > 0
      ? copy(id === 'done' ? 'doneCount' : id === 'partly' ? 'partlyCount' : 'missedCount', {
          count: n
        })
      : ''
  }).filter(Boolean)
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section
        aria-label={copy('answerText')}
        tabIndex={0}
        className="max-h-[36rem] overflow-auto rounded-lg border border-line p-3"
      >
        <h3 className="font-semibold wrap-anywhere">{sheet.prompt}</h3>
        <p className="mt-2 text-sm leading-relaxed whitespace-pre-line wrap-anywhere">
          {sheet.answer || copy('emptyAnswer')}
        </p>
      </section>
      <section aria-label={copy('checklist')} className="flex flex-col gap-3">
        <p role="status" className="text-sm font-semibold">
          {copy('ticked', { given: given.length, total: steps.length })}
          {counts.length > 0 && `: ${counts.join(', ')}`}
        </p>
        {alert}
        <ol className="flex flex-col gap-3">
          {steps.map((step) => {
            const finding = check?.findings.find((f) => f.step_id === step.id)
            return (
              <li key={step.id} className="flex flex-col gap-1 border-t border-line pt-3">
                <p className="wrap-anywhere">{step.text}</p>
                <StepOrigin step={step} />
                <div role="group" aria-label={step.text} className="flex flex-wrap gap-2">
                  {TICKS.map(([id, name]) => {
                    const on = sheet.ticks[step.id] === id
                    return (
                      <Button
                        key={id}
                        aria-pressed={on}
                        variant={on ? 'primary' : 'secondary'}
                        onClick={() => tick(step.id, on ? null : id)}
                      >
                        {message(name)}
                      </Button>
                    )
                  })}
                </div>
                {finding && (
                  <div className="text-sm">
                    <p>{message(FOUND[finding.result])}</p>
                    {finding.quote && (
                      <blockquote className="mt-1 border-l-2 border-line pl-3 text-muted wrap-anywhere">
                        {finding.quote}
                      </blockquote>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm">
          <div>
            <Button disabled={asking || !sheet.answer.trim()} onClick={() => void ask()}>
              {copy('askWhere')}
            </Button>
          </div>
          {asking && <p role="status">{copy('askingAnswer')}</p>}
          {check?.notice && <p>{check.notice}</p>}
          <p className="text-muted">
            {check?.model ? copy('aiRemarks', { model: check.model }) : copy('answerConsent')}
          </p>
        </div>
      </section>
    </div>
  )
}
