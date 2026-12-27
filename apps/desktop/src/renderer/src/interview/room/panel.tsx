import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { useGate } from '../../gate/gate-host'
import {
  usePanelRoomText,
  type InterviewPanelRoomKey
} from '../../i18n/screens/interview-panel-room'
import { useDistractionFree } from '../../timer/distraction-free'
import { field } from '../profile/styles'
import { DAF_ID, PROFILE_CHANGED } from '../profile/profile-panel'
import { useRun } from '../profile/use-run'
import { InterviewRoom, type Signal } from './room'
import { SavedAnswers } from './saved-answers'
import { sampleSignals } from './sample'
import { AssessmentView, PreparationCard } from './preparation-level'

type Schemas = components['schemas']
type Status = Schemas['RoomStatus']
type Settings = Status['settings']
type Result = Schemas['RoomResult']
type Saved = Schemas['RoomSaved']
type Criterion = Schemas['RoomCriterion']
const PATH = '/interview/room'
const CODE = 'interview_room_code'
const TITLES: Record<Criterion['id'], InterviewPanelRoomKey> = {
  facts: 'facts',
  balance: 'balance',
  ethics: 'ethics',
  structure: 'structure'
}
const showDaf = (): void => {
  const daf = document.getElementById(DAF_ID)
  daf?.scrollIntoView({ block: 'start' })
  daf?.querySelector('input')?.focus({ preventScroll: true })
}
const askServer = (): Promise<Signal> => api<Signal>('GET', `${PATH}/now`)

export function InterviewRoomPanel(): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <Panel key={privacyRevision} />
}

function Panel(): React.JSX.Element {
  const tx = usePanelRoomText()
  const [status, setStatus] = useState<Status | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [saved, setSaved] = useState<(Saved & { scored: boolean }) | null>(null)
  const [room, setRoom] = useState<{ ask: () => Promise<Signal>; note: string }>()
  const { active, enter, leave } = useDistractionFree()
  const { busy, error, run } = useRun()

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
    const reload = (): void => void load()
    window.addEventListener(PROFILE_CHANGED, reload)
    return () => window.removeEventListener(PROFILE_CHANGED, reload)
  }, [load])
  const open = (ask: () => Promise<Signal>, note: string): void => {
    setRoom({ ask, note })
    enter() // full screen must be asked for in the press itself
  }

  return (
    <Card role="region" aria-label={tx('region')} className="flex max-w-4xl flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold">{tx('heading')}</h2>
        <p className="mt-1 text-sm text-muted">{tx('intro')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => open(sampleSignals(), tx('sampleNote'))}>{tx('seePanel')}</Button>
        {status && (
          <Button onClick={showDaf}>
            {status.profile_lines.length > 0 || status.name ? tx('changeDaf') : tx('fillDaf')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {saved && (
        <>
          <p className="text-sm">
            {tx('localScore', { score: saved.result.overall })}{' '}
            {tx(saved.deleted_there ? 'deletedServer' : 'stillServer')}
          </p>
          <SavedAnswers ids={saved.answer_ids} scored={saved.scored} />
        </>
      )}
      {status && !result && <PreparationCard preparation={status.preparation} last={status.last} />}
      {status && !result && (
        <Connection
          key={JSON.stringify(status)}
          status={status}
          busy={busy}
          onSave={(settings, code, consent) =>
            void run(async (alive) => {
              if (code) await window.jarvis.secrets.set(CODE, code)
              const next = await api<Status>('PUT', `${PATH}/settings`, { settings, consent })
              if (alive()) setStatus(next)
            })
          }
          onPrepare={() =>
            void run(async (alive) => {
              setSaved(null)
              await api('POST', `${PATH}/prepare`)
              const next = await api<Status>('GET', PATH)
              if (alive()) setStatus(next)
            })
          }
          onOpen={() => open(askServer, '')}
          onResult={() =>
            void run(async (alive) => {
              const found = await api<Result>('GET', `${PATH}/result`)
              if (alive()) setResult(found)
            })
          }
          onWipe={() =>
            void run(async (alive) => {
              await api('DELETE', `${PATH}/data`)
              const next = await api<Status>('GET', PATH)
              if (alive()) setStatus(next)
            })
          }
        />
      )}
      {result && (
        <ResultReview
          result={result}
          busy={busy}
          onClose={() => setResult(null)}
          onSave={(body) =>
            void run(async (alive) => {
              const done = await api<Saved>('POST', `${PATH}/save`, body)
              const next = await api<Status>('GET', PATH)
              if (!alive()) return
              setSaved({ ...done, scored: body.score })
              setResult(null)
              setStatus(next)
            })
          }
        />
      )}
      {active &&
        room &&
        createPortal(
          <InterviewRoom ask={room.ask} note={room.note} onLeave={leave} />,
          document.body
        )}
    </Card>
  )
}

function Connection({
  status,
  busy,
  onSave,
  onPrepare,
  onOpen,
  onResult,
  onWipe
}: {
  status: Status
  busy: boolean
  onSave: (settings: Settings, code: string, consent: boolean) => void
  onPrepare: () => void
  onOpen: () => void
  onResult: () => void
  onWipe: () => void
}): React.JSX.Element {
  const tx = usePanelRoomText()
  const languages = {
    follow: tx('follow'),
    english: tx('english'),
    hindi: tx('hindi'),
    hinglish: tx('hinglish')
  }
  const styles = { board: tx('board'), friendly: tx('friendly'), stern: tx('stern') }
  const id = useId()
  const [settings, setSettings] = useState(status.settings)
  const [topics, setTopics] = useState(status.settings.topics.join(', '))
  const [code, setCode] = useState('')
  const [sure, setSure] = useState(false)
  const set = (changed: Partial<Settings>): void => setSettings({ ...settings, ...changed })
  const next: Settings = {
    ...settings,
    address: settings.address.trim(),
    topics: topics
      .split(',')
      .map((t) => t.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 6)
  }
  const changed = JSON.stringify(next) !== JSON.stringify(status.settings) || code !== ''
  const select = <K extends string>(
    label: string,
    value: K,
    names: Record<K, string>,
    onPick: (value: K) => void
  ): React.JSX.Element => (
    <label className="text-sm font-semibold">
      {label}
      <select className={field} value={value} onChange={(e) => onPick(e.target.value as K)}>
        {(Object.entries(names) as [K, string][]).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <details open={status.settings.address !== '' || undefined} className="flex flex-col gap-4">
      <summary className="cursor-pointer font-semibold">{tx('connection')}</summary>
      <div className="mt-3 flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label htmlFor={`${id}-a`} className="text-sm font-semibold">
            {tx('address')}
            <input
              id={`${id}-a`}
              className={field}
              type="url"
              maxLength={200}
              placeholder="https://"
              value={settings.address}
              onChange={(e) => set({ address: e.target.value })}
            />
          </label>
          <label htmlFor={`${id}-c`} className="text-sm font-semibold">
            {tx('code')}
            <input
              id={`${id}-c`}
              className={field}
              type="password"
              autoComplete="off"
              maxLength={300}
              placeholder={status.code_set ? tx('savedCode') : ''}
              value={code}
              onChange={(e) => setCode(e.target.value.trim())}
            />
          </label>
          {select(tx('language'), settings.language, languages, (language) => set({ language }))}
          {select(tx('interviewers'), settings.style, styles, (style) => set({ style }))}
          {select(
            tx('longest'),
            String(settings.minutes) as '10' | '20' | '30',
            {
              '10': tx('minutes', { minutes: 10 }),
              '20': tx('minutes', { minutes: 20 }),
              '30': tx('minutes', { minutes: 30 })
            },
            (minutes) => set({ minutes: Number(minutes) as Settings['minutes'] })
          )}
          <label htmlFor={`${id}-t`} className="text-sm font-semibold">
            {tx('topics')}
            <input
              id={`${id}-t`}
              className={field}
              maxLength={400}
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
            />
          </label>
        </div>
        <p className="text-sm">
          {status.name ? tx('boardCalls', { name: status.name }) : tx('giveName')}
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={settings.trial}
            disabled={status.prepared}
            onChange={(e) => set({ trial: e.target.checked })}
          />
          <span>
            {tx('trial')}
            {status.prepared && tx('trialLocked')}
          </span>
        </label>
        {!settings.trial && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={settings.send_coverage}
              onChange={(e) => set({ send_coverage: e.target.checked })}
            />
            <span>{tx('sendCoverage')}</span>
          </label>
        )}
        {!settings.trial && status.profile_lines.length > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={settings.send_profile}
              onChange={(e) => set({ send_profile: e.target.checked })}
            />
            <span>
              {tx('sendDaf')} {status.profile_lines.join('; ')}
            </span>
          </label>
        )}
        {changed ? (
          <div>
            <Button
              variant="primary"
              disabled={busy || !next.address || !(code || status.code_set)}
              onClick={() => onSave(next, code, false)}
            >
              {tx('saveChoices')}
            </Button>
          </div>
        ) : (
          !status.consent &&
          status.settings.address !== '' &&
          status.code_set && (
            // The notice names the saved address and lines, so it is shown only once they are saved.
            <div className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm">
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {status.notice.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <div>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => onSave(status.settings, '', true)}
                >
                  {tx('agree')}
                </Button>
              </div>
            </div>
          )
        )}
        {status.blocked && status.consent && <p className="text-sm">{status.blocked}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || changed || status.blocked !== null} onClick={onPrepare}>
            {tx('prepare')}
          </Button>
          {status.prepared && (
            <>
              <Button
                variant="primary"
                disabled={busy || changed || status.blocked !== null}
                onClick={onOpen}
              >
                {tx('openRoom')}
              </Button>
              <Button disabled={busy || changed || status.blocked !== null} onClick={onResult}>
                {tx('getResult')}
              </Button>
              {sure ? (
                <>
                  <Button variant="danger" disabled={busy} onClick={onWipe}>
                    {tx('deleteYes')}
                  </Button>
                  <Button onClick={() => setSure(false)}>{tx('keep')}</Button>
                </>
              ) : (
                <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                  {tx('deleteServer')}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </details>
  )
}

function ResultReview({
  result,
  busy,
  onSave,
  onClose
}: {
  result: Result
  busy: boolean
  onSave: (body: Schemas['RoomSaveIn']) => void
  onClose: () => void
}): React.JSX.Element {
  const tx = usePanelRoomText()
  const heading = useRef<HTMLHeadingElement>(null)
  const [turns, setTurns] = useState(
    result.transcript.map(({ question, answer }) => ({ question, answer }))
  )
  const [score, setScore] = useState(false)
  const [wipe, setWipe] = useState(true)
  const { criteria, summary } = result.scorecard
  const overall = Math.round(criteria.reduce((sum, c) => sum + c.score, 0) / criteria.length)
  useEffect(() => heading.current?.focus(), [])
  return (
    <section aria-label={tx('result')} className="flex flex-col gap-4">
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold">
        {tx('outOf100', { score: overall })}
      </h3>
      <p className="text-sm text-muted">{tx('aiScoreNotice')}</p>
      <p className="text-sm whitespace-pre-line wrap-anywhere">{summary}</p>
      {result.assessment && <AssessmentView assessment={result.assessment} />}
      <ul className="flex flex-col gap-2 text-sm">
        {criteria.map((c) => (
          <li key={c.id} className="border-t border-line pt-2">
            <p className="font-semibold">
              {tx(TITLES[c.id])}: {c.score}
            </p>
            <p className="wrap-anywhere">{c.comment}</p>
          </li>
        ))}
      </ul>
      {turns.length > 0 && <p className="text-sm text-muted">{tx('transcriptNotice')}</p>}
      {turns.map((turn, i) => (
        <div key={i} className="flex flex-col gap-1">
          <p className="font-semibold wrap-anywhere">{turn.question}</p>
          <textarea
            aria-label={tx('answer', { number: i + 1 })}
            className={field}
            rows={3}
            maxLength={6000}
            value={turn.answer}
            onChange={(e) =>
              setTurns(turns.map((t, at) => (at === i ? { ...t, answer: e.target.value } : t)))
            }
          />
        </div>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={score} onChange={(e) => setScore(e.target.checked)} />
        <span>{tx('scoreAnswers')}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} />
        <span>{tx('wipe')}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() =>
            onSave({
              turns: turns.filter((turn) => turn.answer.trim()),
              score,
              delete_there: wipe
            })
          }
        >
          {tx('savePC')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          {tx('closeUnsaved')}
        </Button>
      </div>
    </section>
  )
}
