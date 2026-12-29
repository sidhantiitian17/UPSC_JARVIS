import { useFoundationsCopy } from '../i18n/screens/foundations'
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
const STATE: Record<
  TopicLink['state'],
  'stateSuggested' | 'stateConfirmed' | 'stateOwn' | 'stateRejected'
> = {
  suggested: 'stateSuggested',
  confirmed: 'stateConfirmed',
  own: 'stateOwn',
  rejected: 'stateRejected'
}
const CHOICES: Record<
  TopicLink['state'],
  [LinkDecision, 'confirm' | 'reject' | 'undo' | 'remove'][]
> = {
  suggested: [
    ['confirm', 'confirm'],
    ['reject', 'reject']
  ],
  confirmed: [['undo', 'undo']],
  own: [['undo', 'remove']],
  rejected: [['undo', 'undo']]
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
  const text = useFoundationsCopy()
  const { privacyRevision } = useGate()
  const [open, setOpen] = useState(false)
  return (
    <Card className="flex max-w-3xl flex-col items-start gap-3">
      <h2 className="text-lg font-semibold">{text('heading')}</h2>
      <p className="text-sm text-muted">{text('intro')}</p>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? text('hideLinks') : text('reviewLinks')}
      </Button>
      {open && <Links key={privacyRevision} />}
    </Card>
  )
}

function Links(): React.JSX.Element {
  const text = useFoundationsCopy()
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
      {!data && !error && <p role="status">{text('loadingLinks')}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error === 'That did not work. Check that the local service is running, then try again.'
            ? text('linkFailed')
            : error}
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
            {text('retry')}
          </Button>
        </div>
      )}
      {data && (
        <>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-40">
              {text('paper')}
              <select
                value={paper}
                className={FIELD}
                onChange={(e) => {
                  setPaper(e.target.value)
                  setLimit(STEP)
                }}
              >
                <option value="">{text('allPapers')}</option>
                {[...papers].map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-60 flex-1">
              {text('findLink')}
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
            {text('linkCount', { total: data.links.length, undecided: data.undecided })}
          </p>
          {found.length === 0 && <p>{text('noMatches')}</p>}
          <ul aria-label={text('linksBetween')} className="flex flex-col gap-3">
            {found.slice(0, limit).map((l) => (
              <li
                key={`${l.topic.id}>${l.needs.id}`}
                className="flex flex-col gap-1 border-t border-line pt-3"
              >
                <p className="wrap-anywhere">
                  <strong>{l.topic.title}</strong> {text('needsConnector')}{' '}
                  <strong>{l.needs.title}</strong>
                </p>
                {l.why && <p className="text-muted">{l.why}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">{text(STATE[l.state])}</span>
                  {CHOICES[l.state].map(([decision, label]) => (
                    <Button
                      key={decision}
                      disabled={busy}
                      aria-label={text('linkAction', {
                        action: text(label),
                        topic: l.topic.title,
                        earlier: l.needs.title
                      })}
                      onClick={() => void decide(l.topic.id, l.needs.id, decision)}
                    >
                      {text(label)}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {found.length > limit && (
            <div>
              <Button onClick={() => setLimit(limit + STEP)}>
                {text('showMore', { step: STEP, remaining: found.length - limit })}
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
  const text = useFoundationsCopy()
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
      aria-label={text('addOwn')}
      className="flex flex-col items-start gap-3 border-t border-line pt-4"
    >
      <h3 className="font-semibold">{text('addOwn')}</h3>
      <p className="text-muted">{text('chooseTopic')}</p>
      <label className="w-full">
        {text('thisTopic')}
        <input
          list={options}
          value={topic}
          className={FIELD}
          onChange={(e) => setTopic(e.target.value)}
        />
      </label>
      <label className="w-full">
        {text('needsFirst')}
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
        {text('addLink')}
      </Button>
    </form>
  )
}
