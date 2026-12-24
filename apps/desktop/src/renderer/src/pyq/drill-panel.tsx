import { useCallback, useEffect, useState } from 'react'
import { ApiError, savePyqDrillNote, syncPyqDrill, type PyqDrill } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { PracticePanel } from './practice-panel'

const labels: Record<PyqDrill['stage'], string> = {
  solve: 'Solve · up to 2 minutes',
  analysis: 'Analysis · up to 5 minutes',
  notes: 'Notes · up to 2 minutes',
  done: 'Drill complete'
}
const order: Record<PyqDrill['stage'], number> = { solve: 0, analysis: 1, notes: 2, done: 3 }

function explain(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not update the drill. Try again when the local service is running.'
}

export function DrillPanel({
  initial,
  onBack
}: {
  initial: PyqDrill
  onBack: () => void
}): React.JSX.Element {
  const [view, setView] = useState(initial)
  const [now, setNow] = useState(Date.now)
  const [note, setNote] = useState(initial.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = initial.drill_id
  const deadline = view.stage_until ? Date.parse(view.stage_until) : null
  const remaining = deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000))

  const accept = useCallback((next: PyqDrill) => {
    setView((previous) => (order[next.stage] >= order[previous.stage] ? next : previous))
    setNow(Date.now())
  }, [])

  const refresh = useCallback(
    async (early = false): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        accept(await syncPyqDrill(id, early))
      } catch (e) {
        setError(explain(e))
      } finally {
        setBusy(false)
      }
    },
    [accept, id]
  )

  useEffect(() => {
    if (deadline === null || view.stage === 'done') return
    const tick = window.setInterval(() => setNow(Date.now()), 250)
    const sync = window.setTimeout(() => void refresh(), Math.max(0, deadline - Date.now()) + 100)
    return () => {
      window.clearInterval(tick)
      window.clearTimeout(sync)
    }
  }, [deadline, refresh, view.stage])

  async function save(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      accept(await savePyqDrillNote(id, note))
    } catch (e) {
      // If the save reached the server after the deadline, refresh the authoritative stage.
      const message = explain(e)
      await refresh()
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="9-minute PYQ drill" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">9-minute drill</h1>
        <p className="text-sm font-semibold text-muted">{labels[view.stage]}</p>
        {remaining !== null && view.stage !== 'solve' && view.stage !== 'done' && (
          <time aria-label="Drill phase time remaining" className="ml-auto font-mono tabular-nums">
            {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
          </time>
        )}
      </header>
      <p className="text-sm text-muted">
        One local question. The solve, analysis and notes timers keep running if you leave.
      </p>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          <Button disabled={busy} onClick={() => void refresh()}>
            Refresh drill
          </Button>
        </div>
      )}

      {view.stage === 'solve' || view.stage === 'analysis' ? (
        <PracticePanel
          key={view.stage}
          attempt={view.attempt}
          initialResult={view.verdict}
          onFinished={() => void refresh()}
          onBack={onBack}
        />
      ) : (
        <div>
          <Button disabled={busy} onClick={onBack}>
            Back to questions
          </Button>
        </div>
      )}
      {view.stage === 'analysis' && (
        <div>
          <Button variant="primary" disabled={busy} onClick={() => void refresh(true)}>
            Continue to notes
          </Button>
        </div>
      )}
      {view.stage === 'notes' && (
        <Card className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Private drill note
            <textarea
              className="min-h-24 rounded-lg border border-line bg-app-bg p-2 font-normal"
              rows={4}
              maxLength={2000}
              disabled={busy || remaining === 0}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What will you check or revise before you try again?"
            />
          </label>
          <p className="text-sm text-muted">
            Stored locally only when saved. This draft is optional.
          </p>
          <div>
            <Button
              variant="primary"
              disabled={busy || remaining === 0}
              onClick={() => void save()}
            >
              {note.trim() ? 'Save note and finish drill' : 'Finish without a note'}
            </Button>
          </div>
        </Card>
      )}
      {view.stage === 'done' && (
        <Card className="flex flex-col gap-2">
          <p role="status">
            {view.note ? 'Saved on this device.' : 'Drill complete. No note was saved.'}
          </p>
          {view.note && <p className="whitespace-pre-wrap">{view.note}</p>}
          {!view.note && note.trim() && (
            <div>
              <p className="text-sm text-muted">Unsaved draft. You can copy it before leaving.</p>
              <p className="whitespace-pre-wrap">{note}</p>
            </div>
          )}
        </Card>
      )}
    </section>
  )
}
