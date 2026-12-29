import { useCallback, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { literalLoopback } from '../lib/literal-loopback'

type Schemas = components['schemas']
type StudyAi = Schemas['StudyAiOut']
type Queued = Schemas['QueueItem']
type Router = Schemas['CoachSetupOut']
const route = '/study-ai'

const NAMES: Record<string, string> = {
  ollama: 'Ollama from routing.yaml',
  'owner-local': 'Local model',
  omniroute: 'OmniRoute',
  gemini: 'Gemini',
  study_coach_router: 'Your free AI router',
  study_speech_router: 'Speech router'
}
const nameOf = (name: string): string => NAMES[name] ?? name

const MODES = [
  ['off', 'Off', 'No AI. Features show the result that needs no AI.'],
  ['local', 'This computer only', 'Only the local model you enabled is used.'],
  ['online', 'Free online AI', 'The local model first, then your router, OmniRoute and Gemini.']
] as const

function describe(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = (e.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
    if (e.status === 422) return 'Check the values and try again.'
  }
  if (e instanceof Error && e.message.includes('encryption-unavailable'))
    return 'Your system’s secure storage is unavailable, so the key was not saved.'
  return 'Could not complete that. Nothing was changed.'
}

function RouterSetup({
  onChanged,
  run,
  busy
}: {
  onChanged: () => void
  run: (work: () => Promise<void>) => Promise<void>
  busy: boolean
}): React.JSX.Element {
  const [saved, setSaved] = useState<Router | null>(null)
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const accept = (next: Router | null): void => {
    setSaved(next)
    setUrl(next?.base_url ?? '')
    setModel(next?.model ?? '')
  }
  useEffect(() => {
    let alive = true
    api<Router | null>('GET', '/coach/setup')
      .then((r) => alive && accept(r))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  const changed = saved?.base_url !== literalLoopback(url) || saved?.model !== model.trim()
  const save = (): Promise<void> =>
    run(async () => {
      const typed = key
      const next = await api<Router>('PUT', '/coach/setup', {
        base_url: literalLoopback(url),
        model: model.trim()
      })
      setKey('')
      accept(next)
      // The old key is bound to the old address, so it is retired only once the new route is saved.
      if (saved && saved.secret_name !== next.secret_name)
        await Promise.resolve(window.jarvis.secrets.delete(saved.secret_name)).catch(
          () => undefined
        )
      if (typed) {
        await window.jarvis.secrets.set(next.secret_name, typed)
        accept(await api<Router | null>('GET', '/coach/setup'))
      }
      onChanged()
    })
  const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-3'
  return (
    <fieldset className="flex flex-col gap-3 border-t border-line pt-3" disabled={busy}>
      <legend className="sr-only">Your free AI router</legend>
      <h4 className="font-semibold">Your free AI router</h4>
      <p className="text-sm text-muted">
        FreeLLMAPI, OmniRoute or any OpenAI-compatible service, running on this computer or at an
        https address. The AI study chat uses the same router. Copy the base URL (ending in /v1),
        model and key from the router’s own dashboard.
      </p>
      <label className="flex flex-col gap-1 text-sm">
        Router address
        <input
          className={field}
          type="text"
          spellCheck={false}
          maxLength={256}
          value={url}
          placeholder="http://127.0.0.1:3001/v1"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Router model
        <input
          className={field}
          type="text"
          spellCheck={false}
          maxLength={128}
          value={model}
          placeholder="auto"
          onChange={(e) => setModel(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Router key
        <input
          className={field}
          type="password"
          autoComplete="off"
          maxLength={512}
          value={key}
          placeholder={saved?.key_set && !changed ? '•••••••• (saved)' : 'Paste the router’s key'}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={!url.trim() || !model.trim() || (!changed && !key)}>
          Save free AI router
        </Button>
        <span className="text-sm text-muted">
          {!saved
            ? 'No router saved.'
            : changed
              ? 'A new address or model needs its key again.'
              : saved.key_set
                ? 'Router and key saved.'
                : 'Router saved, but it needs a key before it can be used.'}
        </span>
      </div>
    </fieldset>
  )
}

function Limits({
  data,
  save,
  busy
}: {
  data: StudyAi
  save: (body: Schemas['StudyAiIn']) => Promise<void>
  busy: boolean
}): React.JSX.Element {
  const [draft, setDraft] = useState<Record<string, string>>({})
  const commit = (name: string): Promise<void> => {
    const text = draft[name]?.trim() ?? ''
    return save({ daily_limits: { [name]: text === '' ? null : Number(text) } })
  }
  return (
    <details className="border-t border-line pt-3">
      <summary className="cursor-pointer font-semibold">Daily limits and photo reading</summary>
      <p className="my-2 text-sm text-muted">
        Leave a limit empty for no limit. Tick photos only if that provider’s model can read images.
      </p>
      <ul aria-label="AI provider limits" className="flex flex-col gap-3">
        {data.providers.map((name) => (
          <li key={name} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="min-w-40">
              {nameOf(name)}{' '}
              <span className="text-muted">({data.calls_today[name] ?? 0} calls today)</span>
            </span>
            <input
              type="number"
              min={0}
              max={100000}
              step={1}
              aria-label={`${nameOf(name)} daily limit`}
              className="min-h-10 w-28 rounded-lg border border-line bg-app-bg px-3"
              placeholder="No limit"
              value={draft[name] ?? String(data.daily_limits[name] ?? '')}
              onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
            />
            <Button
              disabled={busy || draft[name] === undefined}
              aria-label={`Save ${nameOf(name)} daily limit`}
              onClick={() => commit(name)}
            >
              Save
            </Button>
            {name !== 'gemini' && name !== 'study_speech_router' && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`${nameOf(name)} reads photos`}
                  disabled={busy}
                  checked={data.image_providers.includes(name)}
                  onChange={(e) =>
                    save({
                      image_providers: e.target.checked
                        ? [...data.image_providers, name]
                        : data.image_providers.filter((n) => n !== name)
                    })
                  }
                />
                Reads photos
              </label>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function StudyAiCard({
  version = 0,
  onSaved
}: {
  version?: number
  onSaved: () => void
}): React.JSX.Element {
  const [data, setData] = useState<StudyAi | null>(null)
  const [waiting, setWaiting] = useState<Queued[]>([])
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const refresh = useCallback(async (): Promise<void> => {
    const [next, items] = await Promise.all([
      api<StudyAi>('GET', route),
      api<Queued[]>('GET', `${route}/queue`)
    ])
    setData(next)
    setWaiting(items)
  }, [])

  useEffect(() => {
    let alive = true
    Promise.all([api<StudyAi>('GET', route), api<Queued[]>('GET', `${route}/queue`)])
      .then(([next, items]) => {
        if (!alive) return
        setData(next)
        setWaiting(items)
      })
      .catch(() => alive && setError('Could not load the study AI settings.'))
    return () => {
      alive = false
    }
  }, [version])

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await work()
    } catch (e) {
      setError(describe(e))
      await refresh().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }
  const save = (body: Schemas['StudyAiIn']): Promise<void> =>
    run(async () => {
      setData(await api<StudyAi>('PUT', route, body))
      setReading(false)
      onSaved()
    })
  const retry = (): Promise<void> =>
    run(async () => {
      const out = await api<Schemas['ReplayOut']>('POST', `${route}/queue/replay`)
      setNote(out.message ?? `${out.done} answered, ${out.pending} still waiting.`)
      await refresh()
    })
  const discard = (id?: number): Promise<void> =>
    run(async () => {
      await api('DELETE', id === undefined ? `${route}/queue` : `${route}/queue/${id}`)
      await refresh()
    })

  const showNotice = data !== null && (reading || data.consent_needed)
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <h3 className="text-xl font-semibold">Study AI</h3>
        <p className="mt-1 text-sm text-muted">
          One switch for every AI feature. Saving a key or router never sends study text by itself.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {data && (
        <>
          <p role="status" className="rounded-lg bg-surface-2 p-3 text-sm">
            {data.status}
          </p>
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="mb-1 text-sm font-semibold">Study AI may use</legend>
            {MODES.map(([mode, label, hint]) => (
              <label key={mode} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="study-ai-mode"
                  aria-label={label}
                  className="mt-1"
                  checked={reading ? mode === 'online' : data.mode === mode}
                  onChange={() => (mode === 'online' ? setReading(true) : save({ mode }))}
                />
                <span>
                  {label}
                  <span className="block text-muted">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {showNotice && (
            <section
              aria-label="Before you turn on online AI"
              className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm"
            >
              <h4 className="font-semibold">Before you turn on online AI</h4>
              <p>Requests can go to:</p>
              <ul className="list-disc pl-5">
                {data.notice.destinations.map((d) => (
                  <li key={d.name} className="break-all">
                    {nameOf(d.name)}: {d.address}
                  </li>
                ))}
              </ul>
              <p>What can leave this PC:</p>
              <ul className="list-disc pl-5">
                {data.notice.leaves_this_pc.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p>Never sent:</p>
              <ul className="list-disc pl-5">
                {data.notice.never_sent.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="text-muted">{data.notice.provider_notice}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => save({ mode: 'online', accept_notice: data.notice.digest })}
                >
                  I agree, turn on online AI
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    data.mode === 'online' ? save({ mode: 'local' }) : setReading(false)
                  }
                >
                  Keep it off
                </Button>
              </div>
            </section>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              aria-label="Offline switch"
              className="mt-1"
              disabled={busy}
              checked={data.offline}
              onChange={(e) => save({ offline: e.target.checked })}
            />
            <span>
              Offline switch
              <span className="block text-muted">
                Only this computer is used: a local model may still answer, but online AI, speech,
                news checks, lecture search and downloads stop. A banner shows while it is on.
              </span>
            </span>
          </label>
          <RouterSetup
            run={run}
            busy={busy}
            onChanged={() => {
              void refresh().catch(() => undefined)
              onSaved()
            }}
          />
          <Limits data={data} save={save} busy={busy} />
          <section aria-label="Waiting AI requests" className="border-t border-line pt-3">
            <h4 className="font-semibold">Waiting requests</h4>
            {waiting.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No AI request is waiting to be tried again.</p>
            ) : (
              <>
                <ul className="my-2 flex flex-col gap-2 text-sm">
                  {waiting.map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3">
                      <span>
                        {q.task.replaceAll('_', ' ')} · {q.status}
                        {q.tries > 0 && ` · tried ${q.tries} times`}
                      </span>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        aria-label={`Discard request ${q.id}`}
                        onClick={() => discard(q.id)}
                      >
                        Discard
                      </Button>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <Button disabled={busy || !data.online_ready || !data.waiting} onClick={retry}>
                    Try again now
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => discard()}>
                    Discard all
                  </Button>
                </div>
              </>
            )}
            {note && <p className="mt-2 text-sm">{note}</p>}
          </section>
        </>
      )}
    </Card>
  )
}
