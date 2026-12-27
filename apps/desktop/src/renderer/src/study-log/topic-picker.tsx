import { useEffect, useId, useState } from 'react'
import { getSyllabusTree, setSessionTags, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { STUDY_LOG_MESSAGES, type StudyLogMessageKey } from '../i18n/screens/study-log'
import { screenText } from '../i18n/screens/types'
import { problemDetail, type LogEntry } from './session-api'

const MAX_TOPICS = 10
const MAX_SHOWN = 40

type Topic = { id: string; title: string; under: string }

function leaves(nodes: SyllabusNode[], under = ''): Topic[] {
  return nodes.flatMap((n) =>
    n.children.length
      ? leaves(n.children, under ? `${under} › ${n.title}` : n.title)
      : [{ id: n.id, title: n.title, under }]
  )
}

/** Replaces the syllabus topics of one finished session. */
export function TopicPicker({
  session,
  onSaved,
  onClose
}: {
  session: LogEntry
  onSaved: () => void
  onClose: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: StudyLogMessageKey, vars?: Record<string, string | number>): string =>
    screenText(STUDY_LOG_MESSAGES, locale, key, vars)
  const search = useId()
  const [all, setAll] = useState<Topic[] | null>(null)
  const [chosen, setChosen] = useState<string[]>(() => session.topics.map((t) => t.id))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ detail?: string } | null>(null)

  useEffect(() => {
    let alive = true
    getSyllabusTree()
      .then((tree) => {
        if (!alive) return
        const found = leaves(tree)
        const known = new Set(found.map((t) => t.id))
        // A session can hold a topic that is not a leaf; keep it so that it can be unticked.
        const extra = session.topics.filter((t) => !known.has(t.id))
        setAll([...extra.map((t) => ({ ...t, under: '' })), ...found])
      })
      .catch((e) => alive && setError({ detail: problemDetail(e) }))
    return () => {
      alive = false
    }
  }, [session])

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length
    ? (all ?? []).filter((t) =>
        words.every((w) => `${t.title} ${t.under}`.toLowerCase().includes(w))
      )
    : []
  // The session's own topics and every chosen one stay visible, so a search never hides what is saved.
  const own = new Set(session.topics.map((t) => t.id))
  const pinned = (all ?? []).filter(
    (t) => own.has(t.id) || (chosen.includes(t.id) && !found.includes(t))
  )
  const others = found.filter((t) => !own.has(t.id))
  const shown = [...pinned, ...others.slice(0, MAX_SHOWN)]

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await setSessionTags(session.id, chosen)
      onSaved()
    } catch (e) {
      setError({ detail: problemDetail(e) })
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={copy('topicPicker', { title: session.document_title })}
      className="flex max-w-2xl flex-col gap-2 rounded-lg border border-line p-3 text-sm"
    >
      <p className="text-muted">{copy('topicCoverageHint')}</p>
      <label htmlFor={search} className="font-semibold">
        {copy('topicFind')}
      </label>
      <input
        id={search}
        value={query}
        maxLength={100}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
        className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
      />
      {!all && !error && <p role="status">{copy('topicLoading')}</p>}
      {all && words.length > 0 && others.length === 0 && (
        <p role="status">{copy('topicNoMatch')}</p>
      )}
      <ul className="max-h-64 overflow-auto">
        {shown.map((t) => (
          <li key={t.id}>
            <label className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                checked={chosen.includes(t.id)}
                disabled={busy || (!chosen.includes(t.id) && chosen.length >= MAX_TOPICS)}
                onChange={(e) =>
                  setChosen((old) =>
                    e.target.checked ? [...old, t.id] : old.filter((id) => id !== t.id)
                  )
                }
              />
              <span>
                {t.title}
                {t.under && <span className="text-muted"> ({t.under})</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {others.length > MAX_SHOWN && (
        <p className="text-muted">{copy('topicShowing', { count: MAX_SHOWN })}</p>
      )}
      {chosen.length >= MAX_TOPICS && <p>{copy('topicCap', { count: MAX_TOPICS })}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error.detail ?? copy('problemFallback')}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={busy || !all || chosen.length === 0}
          onClick={() => void save()}
        >
          {copy('topicSave')}
        </Button>
        <Button disabled={busy} onClick={onClose}>
          {copy('topicCancel')}
        </Button>
      </div>
    </section>
  )
}
