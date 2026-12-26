import { useLocale } from '../i18n/locale-context'
import { MAINS_DAILY_MESSAGES, type MainsDailyMessageKey } from '../i18n/screens/mains-daily'
import { screenText } from '../i18n/screens/types'
import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import type { Attempt } from './attempt-forms'
import { EssayStudio, type EssayText } from './essay-studio'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type View = components['schemas']['OutlineView']
type Draft = components['schemas']['OutlineDraft']
type Mode = View['mode']
const field = 'mt-1 w-full rounded-lg border border-line bg-surface-2 p-2 text-sm'
const modes: { id: Mode; label: string }[] = [
  { id: 'sociology', label: 'Sociology' },
  { id: 'essay', label: 'Essay' },
  { id: 'ethics', label: 'GS4 Ethics' }
]

export function OutlinePanel({
  onAttempt,
  practiceDisabled = false
}: {
  onAttempt?: (attempt: Attempt) => void
  practiceDisabled?: boolean
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsDailyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_DAILY_MESSAGES, locale, key, vars)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('sociology')
  const [view, setView] = useState<View | null>(null)
  const [prompt, setPrompt] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [permission, setPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<MainsDailyMessageKey | ''>('')
  const [error, setError] = useState<MainsDailyMessageKey | ''>('')
  const [essayText, setEssayText] = useState<EssayText>({ draft: '', rewrite: '' })
  const hasEssayText = Boolean(essayText.draft || essayText.rewrite)
  const [marks, setMarks] = useState<'' | 10 | 15>('')
  const starting = useRef(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [reload, setReload] = useState(0)
  const current = view?.draft
  const dirty =
    prompt !== (current?.prompt ?? '') ||
    Object.entries(notes).some(([key, value]) => value !== (current?.notes[key] ?? ''))
  const path = `/mains/outlines/${mode}`

  const prepareLoad = (): void => {
    setView(null)
    setPrompt('')
    setNotes({})
    setBusy(true)
    setError('')
    setMessage('')
    setPermission(false)
    setConfirmRemove(false)
    setMarks('')
  }
  useEffect(() => {
    if (!open) return
    let alive = true
    api<View>('GET', path)
      .then((value) => {
        if (!alive) return
        setView(value)
        setPrompt(value.draft?.prompt ?? '')
        setNotes(value.draft?.notes ?? {})
      })
      .catch(() => {
        if (alive) setError('outlineLoadError')
      })
      .finally(() => {
        if (alive) setBusy(false)
      })
    return () => {
      alive = false
    }
  }, [open, path, reload])

  const save = async (): Promise<void> => {
    if (!view || !prompt.trim() || !permission || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const draft = await api<Draft>('PUT', path, {
        record_id: current?.record_id ?? null,
        revision: current?.revision ?? null,
        prompt,
        notes,
        confirm: true,
        private_use: true
      })
      setView({ ...view, draft })
      setPrompt(draft.prompt)
      setNotes(draft.notes)
      setPermission(false)
      setMessage('outlineSaved')
    } catch {
      setError('outlineSaveError')
    } finally {
      setBusy(false)
    }
  }

  const start = async (): Promise<void> => {
    if (
      !current ||
      dirty ||
      hasEssayText ||
      busy ||
      !marks ||
      !onAttempt ||
      practiceDisabled ||
      starting.current
    )
      return
    starting.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const attempt = await api<Attempt>('POST', `${path}/practice`, {
        record_id: current.record_id,
        revision: current.revision,
        marks
      })
      setMarks('')
      onAttempt(attempt)
    } catch {
      setError('outlineStartError')
    } finally {
      starting.current = false
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (!view || !current || hasEssayText || busy || !confirmRemove) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await api('DELETE', path, {
        record_id: current.record_id,
        revision: current.revision,
        confirm: true
      })
      setView({ ...view, draft: null })
      setPrompt('')
      setNotes({})
      setPermission(false)
      setConfirmRemove(false)
      setMessage('outlineRemoved')
    } catch {
      setError('outlineRemoveError')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label={m('outlineHeading')}>
      <Button
        variant="ghost"
        className="w-full justify-between px-0 text-left"
        aria-expanded={open}
        disabled={open && (busy || dirty || hasEssayText)}
        onClick={() => {
          if (!open) prepareLoad()
          setOpen(!open)
        }}
      >
        {m('outlineHeading')}
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <div className="mt-3 space-y-4 border-t border-line pt-4">
          <p className="text-sm text-muted">{m('outlineIntro')}</p>
          <label className="block text-sm font-medium">
            {m('outlineSpecialty')}
            <select
              className={field}
              value={mode}
              onChange={(e) => {
                prepareLoad()
                setMode(e.target.value as Mode)
              }}
              disabled={busy || dirty || hasEssayText}
            >
              {modes.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {busy && !view && <p role="status">{m('outlineLoading')}</p>}
          {error && (
            <div role="alert" className="text-sm text-danger">
              <p>{m(error)}</p>
              <Button
                onClick={() => {
                  prepareLoad()
                  setReload((n) => n + 1)
                }}
                disabled={busy || dirty || hasEssayText}
              >
                {m('outlineReload')}
              </Button>
            </div>
          )}
          {view && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                void save()
              }}
            >
              <label className="block text-sm font-medium">
                {m('outlinePrompt')}
                <textarea
                  className={field}
                  rows={3}
                  required
                  maxLength={2000}
                  disabled={busy || hasEssayText}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>
              <div className="grid gap-3 min-[900px]:grid-cols-2">
                {view.fields.map((f, index) => (
                  <label
                    key={f.id}
                    className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 text-sm font-medium last:min-[900px]:col-span-2"
                  >
                    <span aria-hidden="true" className="pt-1 text-muted">
                      {index + 1}.
                    </span>
                    <span>
                      {f.label}
                      <textarea
                        className={field}
                        rows={2}
                        maxLength={1200}
                        disabled={busy}
                        value={notes[f.id] ?? ''}
                        aria-label={f.label}
                        onChange={(e) => setNotes({ ...notes, [f.id]: e.target.value })}
                      />
                    </span>
                  </label>
                ))}
              </div>
              {mode === 'essay' && (
                <EssayStudio
                  // A changed outline invalidates previews, but not the owner's prose.
                  key={JSON.stringify([prompt, notes])}
                  prompt={prompt}
                  notes={notes}
                  text={essayText}
                  onTextChange={setEssayText}
                  disabled={busy}
                />
              )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={permission}
                  disabled={busy}
                  onChange={(e) => setPermission(e.target.checked)}
                />
                {m('outlineConsent')}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  type="submit"
                  disabled={busy || !permission || !prompt.trim()}
                >
                  {m('outlineSave')}
                </Button>
                {dirty && (
                  <Button
                    disabled={busy || (hasEssayText && prompt !== (current?.prompt ?? ''))}
                    onClick={() => {
                      setPrompt(current?.prompt ?? '')
                      setNotes(current?.notes ?? {})
                      setPermission(false)
                    }}
                  >
                    {m('outlineDiscard')}
                  </Button>
                )}
                {current && !dirty && (
                  <Button
                    variant="danger"
                    disabled={busy || hasEssayText}
                    onClick={() => setConfirmRemove(true)}
                  >
                    {m('outlineRemove')}
                  </Button>
                )}
              </div>
              {confirmRemove && (
                <div className="space-y-2 border border-line p-3">
                  <p className="text-sm">{m('outlineRemoveQuestion')}</p>
                  <Button
                    variant="danger"
                    disabled={busy || dirty || hasEssayText}
                    onClick={() => void remove()}
                  >
                    {m('outlineConfirmRemove')}
                  </Button>
                  <Button disabled={busy} onClick={() => setConfirmRemove(false)}>
                    {m('outlineKeep')}
                  </Button>
                </div>
              )}
            </form>
          )}
          {current && onAttempt && (
            <div className="space-y-2 border-t border-line pt-4">
              <p className="text-sm text-muted">
                {m('outlineTimedNote')}
                {mode === 'essay' && m('outlineEssayNote')}
              </p>
              <label className="block text-sm font-medium">
                {m('outlineTimedFormat')}
                <select
                  className={field}
                  value={marks}
                  disabled={busy || dirty || hasEssayText || practiceDisabled}
                  onChange={(e) =>
                    setMarks(e.target.value === '10' ? 10 : e.target.value === '15' ? 15 : '')
                  }
                >
                  <option value="">{m('outlineChooseFormat')}</option>
                  <option value="10">{m('outlineTen')}</option>
                  <option value="15">{m('outlineFifteen')}</option>
                </select>
              </label>
              <Button
                disabled={!marks || busy || dirty || hasEssayText || practiceDisabled}
                onClick={() => void start()}
              >
                {m('outlineStart')}
              </Button>
            </div>
          )}
          {message && (
            <p role="status" className="text-sm">
              {m(message)}
            </p>
          )}
        </div>
      )}
    </Card>
  )
}
