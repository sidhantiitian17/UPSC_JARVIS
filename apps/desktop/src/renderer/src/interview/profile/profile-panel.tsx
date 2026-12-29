import {
  useInterviewProfileText,
  type InterviewProfileKey
} from '../../i18n/screens/interview-profile'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { field } from './styles'
import { InterviewUiError, useRun } from './use-run'

type Schemas = components['schemas']
type Profile = Schemas['InterviewProfileOut']
type Questions = Schemas['LikelyQuestions']
type Key = Schemas['LineQuestions']['field']
const PATH = '/interview/profile'
type FormKey = Key | 'name' | 'attempts' | 'motivation'
/** Tells the panel room that the name or the lines it shows are out of date. */
export const PROFILE_CHANGED = 'jarvis:interview-profile'
export const DAF_ID = 'interview-daf'
const ONE: [FormKey, InterviewProfileKey][] = [
  ['name', 'boardName'],
  ['state', 'homeState'],
  ['district', 'homeDistrict'],
  ['graduation', 'graduation'],
  ['optional', 'optional']
]
const MANY: [Key, InterviewProfileKey][] = [
  ['education', 'education'],
  ['work', 'work'],
  ['hobbies', 'hobbies'],
  ['achievements', 'achievements'],
  ['services', 'services'],
  ['cadres', 'cadres']
]
const LABELS = {
  ...Object.fromEntries([...ONE, ...MANY]),
  education: 'educationShort',
  work: 'workShort',
  services: 'servicesShort',
  cadres: 'cadresShort'
} as Record<Key, InterviewProfileKey>
type Form = Record<FormKey, string>
const toForm = (p: Profile): Form =>
  ({
    ...Object.fromEntries(
      [...ONE, ...MANY].map(([key]) => {
        const value = p[key as keyof Profile]
        return [key, Array.isArray(value) ? value.join('\n') : value]
      })
    ),
    attempts: p.attempts?.toString() ?? '',
    motivation: p.motivation
  }) as Form
const toBody = (form: Form): Record<string, string | string[] | number | null> => ({
  ...Object.fromEntries(ONE.map(([key]) => [key, form[key]])),
  ...Object.fromEntries(
    MANY.map(([key]) => [
      key,
      form[key]
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    ])
  ),
  attempts: form.attempts === '' ? null : Number(form.attempts),
  motivation: form.motivation
})

async function save(form: Form): Promise<Profile> {
  try {
    return await api<Profile>('PUT', PATH, toBody(form))
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 422) throw e
    throw new InterviewUiError('profileRefused')
  }
}

export function ProfilePanel({
  onPractise
}: {
  onPractise: (question: string) => void
}): React.JSX.Element {
  const txt = useInterviewProfileText()
  const [form, setForm] = useState<Form | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [questions, setQuestions] = useState<Questions | null>(null)
  const [sure, setSure] = useState(false)
  const [changed, setChanged] = useState(false)
  const [message, setMessage] = useState<InterviewProfileKey | ''>('')
  const { busy, localizedError: error, run } = useRun()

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

  const load = (work: () => Promise<Profile>, done: InterviewProfileKey): void => {
    setSure(false)
    setMessage('')
    void run(async (alive) => {
      const profile = await work()
      window.dispatchEvent(new Event(PROFILE_CHANGED))
      if (!alive()) return
      setForm(toForm(profile))
      setSavedAt(profile.saved_at)
      setChanged(false)
      setMessage(done)
      const found = await api<Questions>('GET', `${PATH}/questions`)
      if (alive()) setQuestions(found)
    })
  }
  const input = (key: FormKey, value: string): void => {
    setForm((now) => now && { ...now, [key]: value })
    setChanged(true)
    setMessage('')
  }
  return (
    <Card
      id={DAF_ID}
      role="region"
      aria-label={txt('profileRegion')}
      className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]"
    >
      <div>
        <h2 className="text-xl font-semibold">{txt('profileHeading')}</h2>
        <p className="mt-1 text-sm text-muted">{txt('profilePrivacy')}</p>
      </div>
      {form && (
        <form
          className="grid gap-3 sm:grid-cols-2"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault()
            load(() => save(form), 'profileSaved')
          }}
        >
          {ONE.map(([key, label]) => (
            <label key={key} className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
              {txt(label)}
              <input
                className={field}
                maxLength={80}
                value={form[key]}
                onChange={(e) => input(key, e.target.value)}
              />
            </label>
          ))}
          {MANY.map(([key, label]) => (
            <label key={key} className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
              {txt(label)} {txt('oneLine')}
              <textarea
                className={field}
                rows={3}
                value={form[key]}
                onChange={(e) => input(key, e.target.value)}
              />
            </label>
          ))}
          <label className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
            {txt('attempts')}
            <input
              className={field}
              type="number"
              min={0}
              max={10}
              step={1}
              value={form.attempts}
              onChange={(e) => input('attempts', e.target.value)}
            />
          </label>
          <label className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere] sm:col-span-2">
            {txt('motivation')}
            <textarea
              className={field}
              rows={3}
              maxLength={1000}
              value={form.motivation}
              onChange={(e) => input('motivation', e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" variant="primary" disabled={busy}>
              {txt('saveProfile')}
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
                      }, 'profileDeleted')
                    }
                  >
                    {txt('deleteProfileYes')}
                  </Button>
                  <Button onClick={() => setSure(false)}>{txt('keepProfile')}</Button>
                </>
              ) : (
                <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                  {txt('deleteProfile')}
                </Button>
              ))}
          </div>
        </form>
      )}
      {message && (
        <p role="status" className="text-sm">
          {txt(message)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'raw' in error ? error.raw : txt(error.key)}
        </p>
      )}
      {questions && questions.lines.length > 0 && (
        <section aria-label={txt('likelyQuestions')} className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">{txt('profileQuestions')}</h3>
          <p className="text-sm text-muted">
            {txt('theseAre')} {questions.label}
            {txt('profileAiNote')}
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
              {txt('addAi')}
            </Button>
          </div>
          {changed && <p className="text-sm">{txt('saveUpdate')}</p>}
          {questions.note && <p className="text-sm">{questions.note}</p>}
          {questions.lines.map((group) => (
            <details key={`${group.field}:${group.line}`}>
              <summary className="cursor-pointer text-sm font-semibold wrap-anywhere">
                {txt(LABELS[group.field])}: {group.line}
              </summary>
              <ul className="mt-2 flex flex-col gap-2 text-sm">
                {group.questions.map((q) => (
                  <li key={q.by + q.text} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-64 wrap-anywhere">
                      {q.text}
                      {q.by === 'ai' && <span className="text-muted"> {txt('aiTag')}</span>}
                    </span>
                    <Button
                      aria-label={txt('practiseAria', { question: q.text })}
                      onClick={() => onPractise(q.text)}
                    >
                      {txt('practise')}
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
