import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { useGate } from '../../gate/gate-host'
import { field } from '../profile/styles'
import { useRun } from '../profile/use-run'
import { SavedAnswers } from './saved-answers'
import { ENDED, LANGUAGES, MINUTES, PAUSES, STYLES } from './text'
import { useLiveInterview, type LiveInterview, type Turn } from './use-live-interview'

type Schemas = components['schemas']
type Status = Schemas['LiveInterviewStatus']
type Settings = Status['settings']
type Style = Schemas['LiveInterviewStart']['style']
const PATH = '/interview/live'

export function LiveInterviewPanel(): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <Panel key={privacyRevision} />
}

function Panel(): React.JSX.Element {
  const [status, setStatus] = useState<Status | null>(null)
  const [saved, setSaved] = useState<{ ids: number[]; scored: boolean } | null>(null)
  const { busy, error, run } = useRun()
  const live = useLiveInterview()
  const open = !['idle', 'review'].includes(live.phase)

  const load = useCallback(
    () =>
      run(async (alive) => {
        const found = await api<Status>('GET', PATH)
        if (alive()) setStatus(found)
      }),
    [run]
  )
  useEffect(() => {
    void load()
  }, [load, live.phase])

  const choose = (settings: Settings, consent: boolean): void =>
    void run(async (alive) => {
      const next = await api<Status>('PUT', `${PATH}/settings`, { settings, consent })
      if (alive()) setStatus(next)
    })

  return (
    <Card role="region" aria-label="Live interview" className="flex max-w-4xl flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold">Live interview</h2>
        <p className="mt-1 text-sm text-muted">
          Talk with an interviewer who listens and asks the next question. Your answers are scored
          afterwards, never while you speak.
        </p>
      </div>
      {(error || live.error) && (
        <p role="alert" className="text-sm text-danger">
          {live.error || error}
        </p>
      )}
      {saved && live.phase === 'idle' && <SavedAnswers {...saved} />}
      {status && !status.consent && live.phase === 'idle' && (
        <Notice status={status} busy={busy} onAgree={() => choose(status.settings, true)} />
      )}
      {status?.consent && live.phase === 'idle' && (
        <Ready
          status={status}
          busy={busy}
          onSettings={(settings) => choose(settings, true)}
          onOff={() => choose(status.settings, false)}
          onStart={(options) => {
            setSaved(null)
            void live.start(options)
          }}
          onShow={(id) => void live.show(id)}
        />
      )}
      {open && <Talking live={live} />}
      {live.phase === 'review' && (
        <Review live={live} onSaved={(ids, scored) => setSaved({ ids, scored })} />
      )}
    </Card>
  )
}

function Notice({
  status,
  busy,
  onAgree
}: {
  status: Status
  busy: boolean
  onAgree: () => void
}): React.JSX.Element {
  return (
    <>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
        {status.notice.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div>
        <Button variant="primary" disabled={busy} onClick={onAgree}>
          I agree, turn on live interview
        </Button>
      </div>
    </>
  )
}

function Ready({
  status,
  busy,
  onSettings,
  onOff,
  onStart,
  onShow
}: {
  status: Status
  busy: boolean
  onSettings: (settings: Settings) => void
  onOff: () => void
  onStart: (options: Schemas['LiveInterviewStart']) => void
  onShow: (id: string) => void
}): React.JSX.Element {
  const ids = useId()
  const [topics, setTopics] = useState('')
  const [style, setStyle] = useState<Style>('board')
  const [useProfile, setUseProfile] = useState(false)
  const { settings } = status
  const select = <K extends string | number>(
    label: string,
    value: K,
    options: [K, string][],
    onPick: (value: K) => void
  ): React.JSX.Element => (
    <label className="text-sm font-semibold">
      {label}
      <select
        className={field}
        value={value}
        disabled={busy}
        onChange={(e) => onPick(options[e.target.selectedIndex][0])}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
  const pairs = <K extends string>(names: Record<K, string>): [K, string][] =>
    Object.entries(names) as [K, string][]

  return (
    <>
      {status.unsaved && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p>
            Your last interview is not saved yet. Closing the app or starting a new one deletes its
            words.
          </p>
          <Button onClick={() => onShow(status.unsaved!)}>Show my last interview</Button>
        </div>
      )}
      <label htmlFor={`${ids}-topics`} className="text-sm font-semibold">
        Topics, separated by commas (optional)
        <input
          id={`${ids}-topics`}
          className={field}
          maxLength={400}
          placeholder="Panchayati Raj, water in my district"
          value={topics}
          onChange={(e) => setTopics(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {select('Interviewer', style, pairs(STYLES), setStyle)}
        {select('Language', settings.language, pairs(LANGUAGES), (language) =>
          onSettings({ ...settings, language })
        )}
        {select(
          'An answer ends after',
          settings.pause_ms,
          ([800, 1500, 2500] as const).map((ms): [Settings['pause_ms'], string] => [
            ms,
            PAUSES[ms]
          ]),
          (pause_ms) => onSettings({ ...settings, pause_ms })
        )}
        {select(
          'Longest interview',
          settings.minutes,
          MINUTES.map((n): [Settings['minutes'], string] => [n, `${n} minutes`]),
          (minutes) => onSettings({ ...settings, minutes })
        )}
      </div>
      {status.profile_lines.length > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={useProfile}
            onChange={(e) => setUseProfile(e.target.checked)}
          />
          <span>
            Also send my {status.profile_lines.length} interview profile{' '}
            {status.profile_lines.length === 1 ? 'line' : 'lines'} to Google for this interview:{' '}
            {status.profile_lines.join('; ')}
          </span>
        </label>
      )}
      {status.blocked && (
        <p className="text-sm">
          {status.blocked}{' '}
          <Link className="text-accent underline" to="/settings">
            Open Settings
          </Link>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy || status.blocked !== null}
          onClick={() =>
            onStart({
              topics: topics
                .split(',')
                .map((t) => t.trim().slice(0, 80))
                .filter(Boolean)
                .slice(0, 6),
              use_profile: useProfile,
              style
            })
          }
        >
          Start with the microphone
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onOff}>
          Turn off live interview
        </Button>
      </div>
      <p className="text-sm text-muted">
        Pressing start opens the microphone and sends your voice to Google. Headphones give the best
        result. Hiding this window, leaving this screen or a minute of silence ends it.
      </p>
    </>
  )
}

const DOING = {
  starting: 'Opening the microphone…',
  connecting: 'Microphone on. Connecting to Google…',
  asking: 'Microphone on. The interviewer is speaking.',
  listening: 'Microphone on and listening. Your voice goes to Google.'
}

function Talking({ live }: { live: LiveInterview }): React.JSX.Element {
  const left = live.secondsLeft
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          className={`size-3 rounded-full bg-danger ${live.phase === 'listening' ? 'motion-safe:animate-pulse' : ''}`}
        />
        <p role="status" className="font-semibold">
          {DOING[live.phase as keyof typeof DOING]}
        </p>
        {left !== null && (
          <span className="text-sm text-muted">{Math.ceil(left / 60)} min left at most</span>
        )}
        <Button variant="danger" onClick={() => void live.stop()}>
          Stop
        </Button>
      </div>
      <section aria-label="Interviewer" className="min-h-16">
        <p className="max-w-prose font-serif text-2xl leading-snug wrap-anywhere">
          {live.question}
        </p>
      </section>
      <section aria-label="What was heard">
        <p className="max-w-prose text-sm text-muted wrap-anywhere">{live.answer}</p>
      </section>
    </>
  )
}

function Review({
  live,
  onSaved
}: {
  live: LiveInterview
  onSaved: (ids: number[], scored: boolean) => void
}): React.JSX.Element {
  const [turns, setTurns] = useState<Turn[]>(live.turns)
  const [busy, setBusy] = useState(false)
  const kept = turns.filter((turn) => turn.answer.trim())
  const save = async (score: boolean): Promise<void> => {
    setBusy(true)
    const ids = await live.save(kept, score)
    if (ids === null) setBusy(false)
    else onSaved(ids, score)
  }
  return (
    <>
      <p role="status" className="text-sm font-semibold">
        Microphone off. {live.ended && live.ended !== 'stopped' ? ENDED[live.ended] : ''}
      </p>
      {turns.length === 0 ? (
        <p className="text-sm">No answer was heard, so there is nothing to save.</p>
      ) : (
        <p className="text-sm text-muted">
          A machine wrote these words down. Correct what it heard wrongly, so that the score is
          about what you said. Empty an answer to leave it out.
        </p>
      )}
      {turns.map((turn, i) => (
        <div key={i} className="flex flex-col gap-1">
          <p className="font-semibold wrap-anywhere">{turn.question}</p>
          <textarea
            aria-label={`Your answer ${i + 1}`}
            className={field}
            rows={4}
            maxLength={6000}
            value={turn.answer}
            onChange={(e) =>
              setTurns(turns.map((t, at) => (at === i ? { ...t, answer: e.target.value } : t)))
            }
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {kept.length > 0 && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => void save(true)}>
              Save and score
            </Button>
            <Button disabled={busy} onClick={() => void save(false)}>
              Save without a score
            </Button>
          </>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => void live.discard()}>
          {turns.length ? 'Delete these words' : 'Close'}
        </Button>
      </div>
    </>
  )
}
