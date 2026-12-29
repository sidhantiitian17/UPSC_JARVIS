import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

type Drill = components['schemas']['DrillOut']

const LIMIT = 240

function ScratchSlot({
  label,
  help,
  check,
  text,
  onChange
}: {
  label: string
  help: string
  check: string
  text: string
  onChange: (text: string) => void
}): React.JSX.Element {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-surface-2 p-3">
      <p className="text-sm text-muted">{help}</p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {label}
        <textarea
          rows={3}
          maxLength={LIMIT}
          autoComplete="off"
          value={text}
          onChange={(event) => onChange(event.target.value.slice(0, LIMIT))}
          className="w-full rounded border border-line bg-app-bg p-2 font-normal"
        />
      </label>
      <p className="text-xs text-muted">
        {words} {words === 1 ? 'word' : 'words'} · {text.length}/{LIMIT} characters
      </p>
      <p className="text-sm">Check yourself: {check}</p>
    </div>
  )
}

export function IntroConclusionDrill({
  questionId,
  revision,
  disabled
}: {
  questionId: number
  revision: number
  disabled: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [introduction, setIntroduction] = useState('')
  const [conclusion, setConclusion] = useState('')
  const [saved, setSaved] = useState<Drill | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) {
    return (
      <Button type="button" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>
        Try intro and conclusion drill
      </Button>
    )
  }
  const edited =
    saved !== null &&
    (saved.introduction !== introduction.trim() || saved.conclusion !== conclusion.trim())
  const canSave =
    introduction.trim() !== '' && conclusion.trim() !== '' && !busy && (!saved || edited)

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch {
      setError(
        'That did not work. Nothing was sent; check the question is still there and try again.'
      )
    } finally {
      setBusy(false)
    }
  }
  const save = (): Promise<void> =>
    run(async () => {
      setSaved(
        await api<Drill>('POST', `/mains/questions/${questionId}/intro-conclusion-drills`, {
          revision,
          introduction: introduction.trim(),
          conclusion: conclusion.trim()
        })
      )
    })
  const feedback = (): Promise<void> =>
    run(async () => {
      if (saved)
        setSaved(await api<Drill>('POST', `/mains/intro-conclusion-drills/${saved.id}/feedback`))
    })
  const remove = (): Promise<void> =>
    run(async () => {
      if (saved) await api('DELETE', `/mains/intro-conclusion-drills/${saved.id}`)
      setSaved(null)
    })
  const close = (): void => {
    setIntroduction('')
    setConclusion('')
    setSaved(null)
    setError('')
    setOpen(false)
  }
  const result = saved?.feedback

  return (
    <section
      aria-label="Private intro and conclusion drill"
      className="mt-3 flex flex-col gap-3 rounded-lg border border-line p-3"
    >
      <div>
        <h4 className="font-semibold">Two-line writing drill</h4>
        <p className="text-xs text-muted">
          Bank question {questionId} · revision {revision} · use the exact question above.
        </p>
        <p className="mt-2 text-sm text-muted">
          Temporary scratch work only unless you choose Save this drill. Closing, filtering or
          refreshing the bank, leaving this view, or changing the question discards unsaved text. No
          timer, grade or XP, and no AI unless you ask for feedback on a saved drill.
        </p>
      </div>
      <div className="grid gap-2 min-[780px]:grid-cols-2">
        <ScratchSlot
          label="Two-line introduction"
          help="Line 1: orient the reader directly to the issue. Line 2: state your central lens, position or scope."
          check="Does this opening address the actual prompt without unsupported claims?"
          text={introduction}
          onChange={setIntroduction}
        />
        <ScratchSlot
          label="Two-line conclusion"
          help="Line 1: return to the question with a reasoned synthesis. Line 2: add a relevant qualification or practical implication if called for."
          check="Does this ending follow from your argument, rather than introduce a new claim or slogan?"
          text={conclusion}
          onChange={setConclusion}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {saved && !edited && <p className="text-sm">Saved on this PC.</p>}
      {result && !edited && (
        <div className="flex flex-col gap-2 rounded-md bg-surface-2 p-3">
          {result.score ? (
            <p>
              <span className="text-xl font-semibold tabular-nums">
                {result.score.low} to {result.score.high}
              </span>{' '}
              out of 100 · practice score range from {result.score.passes} AI readings. This is not
              a UPSC mark.
            </p>
          ) : (
            <p className="text-sm">No practice score range this time.</p>
          )}
          {result.remarks.map((remark, index) => (
            <p key={index} className="text-sm">
              <span className="font-medium capitalize">{remark.slot}: </span>“{remark.quote}” —{' '}
              {remark.comment}
            </p>
          ))}
          {result.notes.map((note) => (
            <p key={note} className="text-sm text-muted">
              {note}
            </p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={!canSave} onClick={() => void save()}>
          Save this drill
        </Button>
        {saved && !edited && (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void feedback()}
            >
              Get AI feedback
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>
              Delete saved drill
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" onClick={close}>
          Close and discard drill
        </Button>
      </div>
    </section>
  )
}
