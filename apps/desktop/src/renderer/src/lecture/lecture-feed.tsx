import { useEffect, useState } from 'react'
import { getCoverage, getReviewQueue, getSyllabusTree, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { AiRankPanel } from './ai-rank-panel'
import { LectureDiscovery } from './lecture-discovery'
import { candidate, FEED_KEY, MAX_LECTURES, parseFeed, rank, watchUrl, type Lecture } from './feed'

type Topic = { id: string; title: string; subject: string }
function collect(nodes: SyllabusNode[], subject = ''): Topic[] {
  return nodes.flatMap((node) => {
    const topicSubject = node.kind === 'subject' ? node.id : subject
    return [
      { id: node.id, title: node.title, subject: topicSubject },
      ...collect(node.children, topicSubject)
    ]
  })
}
function read(): Lecture[] {
  try {
    return parseFeed(localStorage.getItem(FEED_KEY))
  } catch {
    return []
  }
}

export function LectureFeed(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [aiOrder, setAiOrder] = useState<{ key: string; ids: string[] } | null>(null)
  const [records, setRecords] = useState(read)
  const [topics, setTopics] = useState<Topic[]>([])
  const [current, setCurrent] = useState('')
  const [topic, setTopic] = useState('')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [dueSubjects, setDueSubjects] = useState<Set<string>>(new Set())
  const [coverage, setCoverage] = useState<Map<string, number | null>>(new Map())
  const [warning, setWarning] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let active = true
    Promise.allSettled([getSyllabusTree(), getCoverage(), getReviewQueue()]).then(
      ([syllabus, covered, queue]) => {
        if (!active) return
        if (syllabus.status === 'fulfilled') setTopics(collect(syllabus.value))
        if (covered.status === 'fulfilled')
          setCoverage(new Map(covered.value.map((n) => [n.id, n.percent])))
        else setCoverage(new Map())
        if (queue.status === 'fulfilled')
          setDueSubjects(new Set(queue.value.map((item) => item.subject)))
        else setDueSubjects(new Set())
        setWarning(
          [syllabus, covered, queue].some((r) => r.status === 'rejected')
            ? 'Some study context is unavailable; only available evidence is used.'
            : ''
        )
      }
    )
    return () => {
      active = false
    }
  }, [open])
  const due = new Set(topics.filter((t) => dueSubjects.has(t.subject)).map((t) => t.id))
  const ranked = rank(records, { current, due, coverage })
  const rankKey = JSON.stringify(ranked)
  const currentOrder = aiOrder?.key === rankKey ? aiOrder.ids : null
  const ordered = currentOrder
    ? [
        ...currentOrder.flatMap((id) => ranked.filter((row) => row.record.id === id)),
        ...ranked.filter((row) => !currentOrder.includes(row.record.id))
      ]
    : ranked
  function save(next: Lecture[]): void {
    try {
      if (next.length) localStorage.setItem(FEED_KEY, JSON.stringify(next))
      else localStorage.removeItem(FEED_KEY)
      setRecords(next)
      setAiOrder(null)
      setError('')
    } catch {
      setError('Could not save your local lecture list. No change was made.')
    }
  }
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Focused lecture feed</h2>
          <p className="text-sm text-muted">
            Your own approved videos, ranked using local study context.
          </p>
        </div>
        <Button
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            setAiOrder(null)
          }}
        >
          {open ? 'Close feed' : 'Open lecture feed'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">
            No automatic video discovery or playback. Titles and links are owner-entered, not
            checked for content accuracy. Saved in this app profile only; clear the list here.
          </p>
          {warning && <p role="status">{warning}</p>}
          <label className="block">
            Current study topic
            <select
              className="block w-full rounded-md border border-line bg-surface p-2"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            >
              <option value="">No current topic selected</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.id})
                </option>
              ))}
            </select>
          </label>
          <LectureDiscovery
            topics={topics}
            onChoose={(link, selectedTopic) => {
              setUrl(link)
              setTopic(selectedTopic)
              setTitle('')
            }}
          />
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              const entry = candidate(url, title, topic, new Set(topics.map((t) => t.id)))
              if (
                !entry ||
                records.length >= MAX_LECTURES ||
                records.some((r) => r.id === entry.id)
              ) {
                setError(
                  'Use a valid direct YouTube watch link, title and known topic. Duplicate videos and lists over 50 are not allowed.'
                )
                return
              }
              save([...records, entry])
            }}
          >
            <label>
              Lecture title
              <input
                className="block w-full rounded-md border border-line bg-surface p-2"
                value={title}
                maxLength={180}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>
            <label>
              Direct YouTube watch URL
              <input
                className="block w-full rounded-md border border-line bg-surface p-2"
                value={url}
                maxLength={2048}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </label>
            <label>
              Syllabus topic
              <select
                className="block w-full rounded-md border border-line bg-surface p-2"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                required
              >
                <option value="">Select known topic</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.id})
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={!topics.length || records.length >= MAX_LECTURES}>
              Approve and save lecture
            </Button>
          </form>
          {error && <p role="alert">{error}</p>}
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Saved lecture queue ({records.length})</h3>
            <Button disabled={!records.length} onClick={() => save([])}>
              Clear saved queue
            </Button>
          </div>
          <AiRankPanel
            key={rankKey}
            rows={ranked}
            onOrdering={(ids) => setAiOrder(ids ? { key: rankKey, ids } : null)}
          />
          <p className="text-xs text-muted">
            {currentOrder
              ? 'AI-assisted ordering of approved candidates'
              : 'Local evidence ordering'}
          </p>
          <ol className="space-y-2">
            {ordered.map(({ record, reasons }) => (
              <li key={record.id} className="rounded-lg border border-line p-3">
                <p className="font-medium">{record.title}</p>
                <p className="text-xs text-muted">
                  {topics.find((t) => t.id === record.topic)?.title ?? 'Topic unavailable'} ·{' '}
                  {reasons.join(' · ')}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <a
                    className="underline"
                    href={watchUrl(record.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open on YouTube
                  </a>
                  <Button onClick={() => save(records.filter((r) => r.id !== record.id))}>
                    Remove {record.title}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  )
}
