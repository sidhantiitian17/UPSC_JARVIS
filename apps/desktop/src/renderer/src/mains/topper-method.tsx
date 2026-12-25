import { useCallback, useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { problem } from './problem'
import { MethodSheet } from './topper-method-apply'
import { MethodEditor } from './topper-method-editor'
import { MethodLabel, PATH, StepOrigin, type Method } from './topper-method-shared'
import { waitingTalk } from './transcript-handoff'

type View =
  { kind: 'list' } | { kind: 'edit'; method: Method | null } | { kind: 'use'; method: Method }

/** Hides private methods while data is being deleted, and reads them again afterwards. */
export function TopperMethod(): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <Panel key={privacyRevision} />
}

function Panel(): React.JSX.Element {
  const [methods, setMethods] = useState<Method[] | null>(null)
  const [error, setError] = useState('')
  const [view, setView] = useState<View>(() =>
    waitingTalk() ? { kind: 'edit', method: null } : { kind: 'list' }
  )
  const alive = useRef(true)

  const load = useCallback(async (): Promise<void> => {
    try {
      const found = await api<components['schemas']['AnswerMethods']>('GET', PATH)
      if (!alive.current) return
      setMethods(found.methods)
      setError('')
    } catch (e) {
      if (alive.current) setError(problem(e))
    }
  }, [])
  useEffect(() => {
    alive.current = true
    const first = setTimeout(() => void load(), 0)
    return () => {
      alive.current = false
      clearTimeout(first)
    }
  }, [load])
  const back = (): void => {
    setView({ kind: 'list' })
    void load()
  }

  return (
    <Card
      className={`flex flex-col gap-4 ${view.kind === 'use' ? 'max-w-5xl' : 'max-w-3xl'}`}
      role="region"
      aria-labelledby="topper-method-title"
    >
      <div>
        <h2 id="topper-method-title" className="text-xl font-semibold">
          Topper method
        </h2>
        <p className="mt-1 text-sm text-muted">
          Turn a talk or notes about answer writing into your own checklist, then tick it on your
          own answers. It is one person&apos;s way, not a UPSC rule. This works without AI.
        </p>
      </div>
      {view.kind === 'edit' && <MethodEditor method={view.method} onClose={back} />}
      {view.kind === 'use' && <MethodSheet method={view.method} onClose={back} />}
      {view.kind === 'list' && (
        <>
          <div>
            <Button variant="primary" onClick={() => setView({ kind: 'edit', method: null })}>
              Make a method
            </Button>
          </div>
          {error && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="status" className="text-danger">
                {error}
              </p>
              <Button onClick={() => void load()}>Load methods again</Button>
            </div>
          )}
          {!methods && !error && <p className="text-sm text-muted">Loading your methods…</p>}
          {methods?.length === 0 && (
            <p className="text-sm">
              No method saved yet. Start with a talk you liked, or your notes.
            </p>
          )}
          {methods && methods.length > 0 && (
            <ul aria-label="My methods" className="flex flex-col gap-4">
              {methods.map((method) => (
                <Saved
                  key={method.id}
                  method={method}
                  onUse={() => setView({ kind: 'use', method })}
                  onEdit={() => setView({ kind: 'edit', method })}
                  onDeleted={() => void load()}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}

function Saved({
  method,
  onUse,
  onEdit,
  onDeleted
}: {
  method: Method
  onUse: () => void
  onEdit: () => void
  onDeleted: () => void
}): React.JSX.Element {
  const [sure, setSure] = useState(false)
  const [error, setError] = useState('')
  const missed = method.most_missed
  const remove = async (): Promise<void> => {
    try {
      await api('DELETE', `${PATH}/${method.id}`)
      onDeleted()
    } catch (e) {
      setError(problem(e))
    }
  }
  return (
    <li className="flex flex-col gap-2 border-t border-line pt-3">
      <h3 className="font-semibold wrap-anywhere">{method.title}</h3>
      <MethodLabel method={method} />
      <details>
        <summary className="cursor-pointer text-sm font-semibold">
          Steps ({method.steps.length})
        </summary>
        <ol className="mt-2 flex list-decimal flex-col gap-2 pl-6 text-sm">
          {method.steps.map((step) => (
            <li key={step.id} className="wrap-anywhere">
              {step.text}
              <StepOrigin step={step} />
            </li>
          ))}
        </ol>
      </details>
      {missed && (
        <p className="text-sm wrap-anywhere">
          In your last {missed.answers} answers you ticked “missed” most often, {missed.missed}{' '}
          times, on:{' '}
          {method.steps
            .filter((step) => missed.steps.includes(step.id))
            .map((step) => step.text)
            .join('; ')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {sure ? (
          <>
            <span className="text-sm">Delete this method and its ticks? Your answers stay.</span>
            <Button variant="danger" onClick={() => void remove()}>
              Yes, delete
            </Button>
            <Button onClick={() => setSure(false)}>Keep</Button>
          </>
        ) : (
          <>
            <Button onClick={onUse}>Use on an answer</Button>
            <Button onClick={onEdit}>Edit</Button>
            <Button variant="ghost" onClick={() => setSure(true)}>
              Delete
            </Button>
          </>
        )}
      </div>
    </li>
  )
}
