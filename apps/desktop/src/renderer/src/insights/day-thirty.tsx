import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Report = components['schemas']['ThenAndNow']
type Topic = components['schemas']['TopicThenAndNow']
type Kind = components['schemas']['KindThenAndNow']
type RightOf = components['schemas']['RightOf']

const VERDICT = { better: 'Better', lower: 'Lower', within_chance: 'Too close to call' }

function spoken(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function Bar({
  when,
  side,
  fill
}: {
  when: string
  side: RightOf
  fill: string
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[6rem_1fr_7rem] items-center gap-3 text-sm">
      <dt className="text-muted">{when}</dt>
      <dd className="order-last tabular-nums">
        {side.right} of {side.total} right
      </dd>
      <dd aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-2">
        <span
          className={`block h-full ${fill}`}
          style={{ width: `${(100 * side.right) / side.total}%` }}
        />
      </dd>
    </div>
  )
}

function Bars({ kind }: { kind: Kind }): React.JSX.Element {
  return (
    <>
      <dl className="space-y-1">
        <Bar when="At the start" side={kind.then} fill="bg-muted" />
        <Bar when="Last 14 days" side={kind.now} fill="bg-accent" />
      </dl>
      <p className="text-xs text-muted">
        Start: {spoken(kind.then_from)} to {spoken(kind.then_to)}.
      </p>
    </>
  )
}

function Compared({ topic, headline }: { topic: Topic; headline: Kind }): React.JSX.Element {
  return (
    <li aria-label={topic.title} className="space-y-2 rounded-lg border border-line p-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 font-semibold break-words">{topic.title}</h3>
        <span className="shrink-0 text-sm text-muted">Day 1 → Day {topic.day}</span>
      </div>
      <p className="text-sm font-medium">{headline.label}</p>
      <Bars kind={headline} />
      <p className="text-sm">{topic.sentence}</p>
      <p className="text-xs text-muted">{headline.note}</p>
      {topic.others.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            Other kinds of question ({topic.others.length})
          </summary>
          <ul className="mt-2 space-y-3">
            {topic.others.map((kind) => (
              <li key={kind.kind} className="space-y-1">
                <p className="text-sm font-medium">
                  {kind.label} · {VERDICT[kind.verdict]}
                </p>
                <Bars kind={kind} />
                <p className="text-xs text-muted">{kind.note}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

function Short({ title, topics }: { title: string; topics: Topic[] }): React.JSX.Element | null {
  if (!topics.length) return null
  return (
    <section className="space-y-1">
      <h3 className="font-semibold">{title}</h3>
      <ul aria-label={title} className="divide-y divide-line text-sm">
        {topics.map((topic) => (
          <li key={topic.node_id} className="py-2">
            <p className="font-medium break-words">{topic.title}</p>
            <p className="text-muted">{topic.sentence}</p>
            {topic.missing.length > 0 && (
              <p className="text-xs text-muted">So far: {topic.missing.join('; ')}.</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DayThirty(): React.JSX.Element {
  const [data, setData] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      setData(await api<Report>('GET', '/competence/then-and-now'))
    } catch {
      setData(null)
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const compared = data?.topics.filter((topic) => topic.headline) ?? []
  const inState = (state: Topic['state']): Topic[] =>
    data?.topics.filter((topic) => topic.state === state) ?? []

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">Day 1 and now, topic by topic</h2>
          <p className="text-sm text-muted">
            What your answers show after a month, not how many hours you read.
          </p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? 'Refresh comparison' : 'Compare my topics'}
        </Button>
      </div>
      {busy && <p role="status">Reading your answers…</p>}
      {error && <p role="alert">Could not compare your topics. Try again.</p>}
      {data && (
        <div className="space-y-4" aria-live="polite">
          {data.topics.length === 0 ? (
            <p className="text-sm">
              No answers on a syllabus topic yet. A topic starts with your first recall check or
              past question on it. Once you have answered 5 different questions of one kind, the
              comparison opens 30 days after the first one, or a little later if the 5 took long.
            </p>
          ) : (
            <p className="text-sm">
              {data.counts.better} better · {data.counts.within_chance} too close to call ·{' '}
              {data.counts.lower} lower · {data.counts.waiting} waiting · {data.counts.thin} need
              more answers
            </p>
          )}
          {compared.length > 0 && (
            <ul aria-label="Compared topics" className="space-y-3">
              {compared.map(
                (topic) =>
                  topic.headline && (
                    <Compared key={topic.node_id} topic={topic} headline={topic.headline} />
                  )
              )}
            </ul>
          )}
          <Short title="Not open yet" topics={inState('waiting')} />
          <Short title="Too few answers" topics={inState('thin')} />
          <p className="text-sm text-muted">{data.interpretation}</p>
        </div>
      )}
    </Card>
  )
}
