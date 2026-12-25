import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { field } from './styles'
import { useRun } from './use-run'

type Schemas = components['schemas']
type Profile = Schemas['InterviewProfileOut']
type Questions = Schemas['LikelyQuestions']
type Key = Schemas['LineQuestions']['field']
const PATH = '/interview/profile'
const ONE: [Key, string][] = [
  ['state', 'Home state'],
  ['district', 'Home district'],
  ['graduation', 'Graduation subject']
]
const MANY: [Key, string][] = [
  ['work', 'Work experience'],
  ['hobbies', 'Hobbies'],
  ['services', 'Service preferences, first choice first'],
  ['cadres', 'Cadre preferences, first choice first']
]
const LABELS = Object.fromEntries([...ONE, ...MANY]) as Record<Key, string>
type Form = Record<Key, string>
const toForm = (p: Profile): Form =>
  Object.fromEntries(
    [...ONE, ...MANY].map(([key]) => {
      const value = p[key]
      return [key, Array.isArray(value) ? value.join('\n') : value]
    })
  ) as Form
const toBody = (form: Form): Record<Key, string | string[]> =>
  Object.fromEntries([
    ...ONE.map(([key]) => [key, form[key]]),
    ...MANY.map(([key]) => [
      key,
      form[key]
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    ])
  ]) as Record<Key, string | string[]>

async function save(form: Form): Promise<Profile> {
  try {
    return await api<Profile>('PUT', PATH, toBody(form))
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 422) throw e
    throw new ApiError(422, {
      detail:
        'Not saved. Use at most 8 lines of 160 characters each, and leave out web and email ' +
        'addresses, phone numbers and identity numbers.'
    })
  }
}

export function ProfilePanel({
  onPractise
}: {
  onPractise: (question: string) => void
}): React.JSX.Element {
  const [form, setForm] = useState<Form | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [questions, setQuestions] = useState<Questions | null>(null)
  const [sure, setSure] = useState(false)
  const [changed, setChanged] = useState(false)
  const [message, setMessage] = useState('')
  const { busy, error, run } = useRun()

  useEffect(() => {
    void run(async (alive) => {
      const profile = await api<Profile>('GET', PATH)
      const found = await api<Questions>('GET', `${PATH}/questions`)
      if (!alive()) return
      setForm(toForm(profile))
      setSavedAt(profile.saved_at)
      setQuestions(found)
    })
  }, [run])

  const load = (work: () => Promise<Profile>, done: string): void => {
    setSure(false)
    setMessage('')
    void run(async (alive) => {
      const profile = await work()
      if (!alive()) return
      setForm(toForm(profile))
      setSavedAt(profile.saved_at)
      setChanged(false)
      setMessage(done)
      const found = await api<Questions>('GET', `${PATH}/questions`)
      if (alive()) setQuestions(found)
    })
  }
  const input = (key: Key, value: string): void => {
    setForm((now) => now && { ...now, [key]: value })
    setChanged(true)
    setMessage('')
  }
  return (
    <Card role="region" aria-label="Interview profile" className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold">My interview profile (DAF)</h2>
        <p className="mt-1 text-sm text-muted">
          Saved on this PC until you delete it. Leave out your name, address, phone and application
          number.
        </p>
      </div>
      {form && (
        <form
          className="grid gap-3 sm:grid-cols-2"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault()
            load(() => save(form), 'Profile saved.')
          }}
        >
          {ONE.map(([key, label]) => (
            <label key={key} className="text-sm font-semibold">
              {label}
              <input
                className={field}
                maxLength={80}
                value={form[key]}
                onChange={(e) => input(key, e.target.value)}
              />
            </label>
          ))}
          {MANY.map(([key, label]) => (
            <label key={key} className="text-sm font-semibold">
              {label} (one per line)
              <textarea
                className={field}
                rows={3}
                value={form[key]}
                onChange={(e) => input(key, e.target.value)}
              />
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" variant="primary" disabled={busy}>
              Save profile
            </Button>
            {savedAt &&
              (sure ? (
                <>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      load(async () => {
                        await api('DELETE', PATH)
                        return api<Profile>('GET', PATH)
                      }, 'Profile and its questions deleted.')
                    }
                  >
                    Yes, delete profile and its questions
                  </Button>
                  <Button onClick={() => setSure(false)}>Keep profile</Button>
                </>
              ) : (
                <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                  Delete profile
                </Button>
              ))}
          </div>
        </form>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {questions && questions.lines.length > 0 && (
        <section aria-label="Likely questions" className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">Questions on your profile</h3>
          <p className="text-sm text-muted">
            These are {questions.label}. AI questions send only the profile lines above to the AI
            you allowed in Settings. With study AI set to local, they stay on this PC.
          </p>
          <div>
            <Button
              disabled={busy || changed}
              onClick={() =>
                void run(async (alive) => {
                  const next = await api<Questions>('POST', `${PATH}/questions`)
                  if (alive()) setQuestions(next)
                })
              }
            >
              Add AI questions
            </Button>
          </div>
          {changed && <p className="text-sm">Save the profile to update its questions.</p>}
          {questions.note && <p className="text-sm">{questions.note}</p>}
          {questions.lines.map((group) => (
            <details key={`${group.field}:${group.line}`}>
              <summary className="cursor-pointer text-sm font-semibold wrap-anywhere">
                {LABELS[group.field].split(',')[0]}: {group.line}
              </summary>
              <ul className="mt-2 flex flex-col gap-2 text-sm">
                {group.questions.map((q) => (
                  <li key={q.by + q.text} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-64 wrap-anywhere">
                      {q.text}
                      {q.by === 'ai' && <span className="text-muted"> (AI)</span>}
                    </span>
                    <Button aria-label={`Practise: ${q.text}`} onClick={() => onPractise(q.text)}>
                      Practise
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}
    </Card>
  )
}
