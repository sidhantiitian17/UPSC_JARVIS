import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { getSettings, putSettings } from '../api/client'
import { getFirstRun, reason, saveFirstRun } from '../api/library-folder'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { StudyAiCard } from '../screens/study-ai-card'

type Settings = components['schemas']['SettingsOut']
type FolderKey = 'library_path' | 'vault_path'

const STEPS = [
  {
    title: 'Library folder',
    text: 'PDFs you put in this folder are added to your library by themselves. The files stay where they are.'
  },
  {
    title: 'Vault folder',
    text: 'Your notes, highlights and study logs are written here as plain Markdown files, for example an Obsidian vault.'
  },
  { title: 'Exam date', text: 'Your plan and the days left are counted from this date.' },
  {
    title: 'Study AI',
    text: 'Everything works without AI. Choose what AI may be used, if any. You can change this in Settings.'
  }
] as const

/** Four optional steps on a new profile. Nothing else in the app waits for them. */
export function FirstRun(): React.JSX.Element | null {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [show, setShow] = useState(false)
  const [step, setStep] = useState(0)
  const [date, setDate] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      const { show: offered } = await getFirstRun()
      if (!offered) return
      const saved = await getSettings()
      if (!alive) return
      setSettings(saved)
      setDate(saved.exam_date ?? '')
      setShow(true)
    }
    load().catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (!show || !settings) return null

  const attempt = async (work: () => Promise<void>): Promise<void> => {
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(reason(e, 'Could not save that. Nothing was changed.'))
    }
  }
  const save = (body: components['schemas']['SettingsIn']): Promise<void> =>
    attempt(async () => {
      // Said first, so that the steps are still offered if the app is closed half-way.
      await saveFirstRun({ started: true, finished: false })
      setSettings(await putSettings(body))
    })
  const finish = (): Promise<void> =>
    attempt(async () => {
      await saveFirstRun({ started: false, finished: true })
      setShow(false)
    })
  const chooseFolder = (key: FolderKey): Promise<void> =>
    attempt(async () => {
      const picked = await window.jarvis.pickFolder()
      if (picked) await save({ [key]: picked })
    })

  const last = step === STEPS.length - 1
  const { title, text } = STEPS[step]
  const folder: FolderKey | null = step === 0 ? 'library_path' : step === 1 ? 'vault_path' : null
  const done = folder ? settings[folder] !== null : step === 2 ? settings.exam_date !== null : last

  return (
    <Card role="region" aria-label="First steps" className="flex max-w-3xl flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            First steps · {step + 1} of {STEPS.length}
          </p>
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-muted">{text}</p>
        </div>
        <Button variant="ghost" onClick={finish}>
          Skip all
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {folder && (
        <div className="flex flex-wrap items-center gap-4">
          <Button onClick={() => chooseFolder(folder)}>
            {settings[folder] ? 'Change folder' : 'Choose folder'}
          </Button>
          {settings[folder] && <code className="text-sm break-all">{settings[folder]}</code>}
        </div>
      )}
      {step === 2 && (
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1 text-sm">
            Exam date
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
            />
          </label>
          <Button
            disabled={!date || date === settings.exam_date}
            onClick={() => save({ exam_date: date })}
          >
            Save date
          </Button>
          {settings.exam_date && <span className="text-sm">Saved: {settings.exam_date}</span>}
        </div>
      )}
      {last && <StudyAiCard onSaved={() => undefined} />}
      <div className="flex gap-2">
        {step > 0 && (
          <Button variant="ghost" onClick={() => setStep(step - 1)}>
            Back
          </Button>
        )}
        <Button onClick={last ? finish : () => setStep(step + 1)}>
          {last ? 'Finish' : done ? 'Next' : 'Skip this step'}
        </Button>
      </div>
    </Card>
  )
}
