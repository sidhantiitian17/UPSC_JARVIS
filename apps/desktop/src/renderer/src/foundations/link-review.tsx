import { useEffect, useId, useMemo, useState } from 'react'
import { getSyllabusTree, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import {
  decideLink,
  getLinks,
  problem,
  type LinkDecision,
  type TopicLink,
  type TopicLinks
} from './link-api'

const STEP = 20
const STATE: Record<TopicLink['state'], string> = {
  suggested: 'Suggested, not looked at yet',
  confirmed: 'Confirmed by you',
  own: 'Added by you',
  rejected: 'Marked as not related, not used'
}
const CHOICES: Record<TopicLink['state'], [LinkDecision, string][]> = {
  suggested: [
    ['confirm', 'Confirm'],
    ['reject', 'Not related']
  ],
  confirmed: [['undo', 'Undo']],
  own: [['undo', 'Remove']],
  rejected: [['undo', 'Undo']]
}
const FIELD = 'mt-1 block min-h-10 w-full rounded-lg border border-line bg-app-bg px-3'

/** Every topic by the text it is offered with. Titles repeat between papers, so the paper is part of it. */
function byLabel(tree: SyllabusNode[]): Map<string, string> {
  const found = new Map<string, string>()
  const walk = (nodes: SyllabusNode[], paper?: string): void =>
    nodes.forEach((n) => {
      if (paper) found.set(`${n.title} (${paper})`, n.id)
      walk(n.children, paper ?? n.title)
    })
  walk(tree)
  return found
}

/** A link stays where it was after a decision, so that it can be undone at once. A new one comes first. */
function inPlace(old: TopicLink[], next: TopicLink[]): TopicLink[] {
  const at = new Map(old.map((l, i) => [`${l.topic.id}>${l.needs.id}`, i]))
  const place = (l: TopicLink): number => at.get(`${l.topic.id}>${l.needs.id}`) ?? -1
  return [...next].sort((a, b) => place(a) - place(b))
}

export function LinkReview(): React.JSX.Element {
  const { privacyRevision } = useGate()
  const [open, setOpen] = useState(false)
  return (
    <Card className="flex max-w-3xl flex-col items-start gap-3">
      <h2 className="text-lg font-semibold">Which topics build on which</h2>
      <p className="text-sm text-muted">
        After a wrong answer the app uses these links to name an earlier topic that may be weak.
        They were drafted by the assistant, not taken from UPSC, and stay suggestions until you
        confirm them.
      </p>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide the links' : 'Review the links'}
      </Button>
      {open && <Links key={privacyRevision} />}
    </Card>
  )
}

function Links(): React.JSX.Element {
  const [data, setData] = useState<TopicLinks | null>(null)
  const [tries, setTries] = useState(0)
  const [paper, setPaper] = useState('')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(STEP)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getLinks()
      .then((found) => alive && setData(found))
      .catch((e) => alive && setError(problem(e)))
    return () => {
      alive = false
    }
  }, [tries])

  const decide = async (topic: string, node: string, decision: LinkDecision): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      const next = await decideLink(topic, node, decision)
      setData((old) => ({ ...next, links: inPlace(old?.links ?? [], next.links) }))
      return true
    } catch (e) {
      setError(problem(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const papers = new Map(data?.links.map((l) => [l.paper.id, l.paper.title]))
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = (data?.links ?? []).filter(
    (l) =>
      (!paper || l.paper.id === paper) &&
      words.every((w) => `${l.topic.title} ${l.needs.title}`.toLowerCase().includes(w))
  )
  return (
    <div className="flex w-full flex-col gap-4 text-sm">
      {!data && !error && <p role="status">Loading the links…</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {!data && error && (
        <div>
          <Button
            onClick={() => {
              setError(null)
              setTries(tries + 1)
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {data && (
        <>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-40">
              Paper
              <select
                value={paper}
                className={FIELD}
                onChange={(e) => {
                  setPaper(e.target.value)
                  setLimit(STEP)
                }}
              >
                <option value="">All papers</option>
                {[...papers].map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-60 flex-1">
              Find a link
              <input
                value={query}
                maxLength={100}
                className={FIELD}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLimit(STEP)
                }}
              />
            </label>
          </div>
          <p role="status" className="text-muted">
            {data.links.length} links, {data.undecided} not looked at yet.
          </p>
          {found.length === 0 && <p>No link matches.</p>}
          <ul aria-label="Links between topics" className="flex flex-col gap-3">
            {found.slice(0, limit).map((l) => (
              <li
                key={`${l.topic.id}>${l.needs.id}`}
                className="flex flex-col gap-1 border-t border-line pt-3"
              >
                <p className="wrap-anywhere">
                  <strong>{l.topic.title}</strong> needs <strong>{l.needs.title}</strong>
                </p>
                {l.why && <p className="text-muted">{l.why}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">{STATE[l.state]}</span>
                  {CHOICES[l.state].map(([decision, label]) => (
                    <Button
                      key={decision}
                      disabled={busy}
                      aria-label={`${label}: ${l.topic.title} needs ${l.needs.title}`}
                      onClick={() => void decide(l.topic.id, l.needs.id, decision)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {found.length > limit && (
            <div>
              <Button onClick={() => setLimit(limit + STEP)}>
                Show {STEP} more of {found.length - limit}
              </Button>
            </div>
          )}
          <AddLink busy={busy} onAdd={(topic, node) => decide(topic, node, 'add')} />
        </>
      )}
    </div>
  )
}

function AddLink({
  busy,
  onAdd
}: {
  busy: boolean
  onAdd: (topic: string, node: string) => Promise<boolean>
}): React.JSX.Element | null {
  const options = useId()
  const [tree, setTree] = useState<SyllabusNode[]>([])
  const [topic, setTopic] = useState('')
  const [node, setNode] = useState('')
  const known = useMemo(() => byLabel(tree), [tree])

  useEffect(() => {
    let alive = true
    getSyllabusTree()
      .then((found) => alive && setTree(found))
      .catch(() => undefined) // the links above still work without the form
    return () => {
      alive = false
    }
  }, [])

  if (known.size === 0) return null
  const from = known.get(topic)
  const to = known.get(node)
  const add = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (from && to && (await onAdd(from, to))) {
      setTopic('')
      setNode('')
    }
  }
  return (
    <form
      onSubmit={(e) => void add(e)}
      aria-label="Add your own link"
      className="flex flex-col items-start gap-3 border-t border-line pt-4"
    >
      <h3 className="font-semibold">Add your own link</h3>
      <p className="text-muted">Type a few words and choose a topic from the list.</p>
      <label className="w-full">
        This topic
        <input
          list={options}
          value={topic}
          className={FIELD}
          onChange={(e) => setTopic(e.target.value)}
        />
      </label>
      <label className="w-full">
        needs this one first
        <input
          list={options}
          value={node}
          className={FIELD}
          onChange={(e) => setNode(e.target.value)}
        />
      </label>
      <datalist id={options}>
        {[...known.keys()].map((label) => (
          <option key={label} value={label} />
        ))}
      </datalist>
      <Button type="submit" disabled={busy || !from || !to}>
        Add link
      </Button>
    </form>
  )
}
