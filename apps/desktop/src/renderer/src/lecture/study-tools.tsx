import { useEffect, useState, useRef } from 'react'
import type { components, LectureApi, LecturePage } from '@jarvis/shared'
import { api, getSyllabusTree, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'

type Log = components['schemas']['LectureWatch']
const field = 'w-full rounded-lg border border-line bg-surface-2 p-2'

export function StudyTools({
  page,
  browser
}: {
  page: LecturePage
  browser: LectureApi
}): React.JSX.Element {
  const path = '/lectures/' + page.id
  const [nodes, setNodes] = useState<SyllabusNode[]>([])
  const [log, setLog] = useState<Log>()
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const previous = useRef<{ time: number; at: number } | null>(null)
  const remainder = useRef(0)
  useEffect(() => {
    void Promise.all([getSyllabusTree(), api<Log>('GET', path)]).then(
      ([tree, record]) => {
        setNodes(tree)
        setLog(record)
      },
      () => setMessage('Could not load lecture history')
    )
  }, [path])
  useEffect(() => {
    const last = previous.current
    const now = performance.now()
    previous.current = page.playing && page.at !== null ? { time: now, at: page.at } : null
    if (!last || !previous.current) return
    const elapsed = (now - last.time) / 1000
    const movement = previous.current.at - last.at
    if (elapsed > 3 || movement <= 0 || movement > elapsed * 3) return
    remainder.current += elapsed
    const seconds = Math.floor(remainder.current)
    if (seconds < 1) return
    remainder.current -= seconds
    void api<Log>('POST', path, { seconds }).then(
      (result) =>
        setLog(
          (old) => old && { ...old, seconds: Math.max(old?.seconds ?? 0, result.seconds ?? 0) }
        ),
      () => setMessage('Watch time could not be saved')
    )
  }, [page, path])
  async function act(action: 'ask' | 'note' | 'link', node?: string): Promise<void> {
    setBusy(true)
    setMessage('')
    try {
      const current = await browser.lecture()
      if (current?.id !== page.id || !current.unlocked) throw Error()
      if (action === 'link') {
        const saved = await api<Log>('POST', path, { node: node || null })
        setLog(saved)
        setMessage('Link updated')
      } else if (action === 'note' && current.at !== null) {
        const at = Math.floor(current.at)
        await api('POST', path + '/note', { at, text: note })
        setMessage('Saved at ' + at + 's in vault')
        setNote('')
      } else if (action === 'ask') {
        setAnswer('')
        const context = [current.title, current.description, current.transcript].join('\n')
        setAnswer(await api<string>('POST', '/lectures/ask', { question, context }))
      }
    } catch {
      setMessage(
        action === 'note'
          ? 'Not saved. Check vault in Settings.'
          : 'Unavailable. Check the page and Study AI.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <span>Watched: {log?.seconds ?? 0}s · Not verified time</span>
      <select
        className={field}
        aria-label="Syllabus node"
        disabled={!log || busy}
        value={log?.node ?? ''}
        onChange={(e) => void act('link', e.target.value)}
      >
        <option value="">Link a syllabus node</option>
        {nodes.map((n) => (
          <option key={n.id} value={n.id}>
            {n.paper} · {n.title}
          </option>
        ))}
      </select>
      <p className="text-muted">
        {page.transcript
          ? 'Ask sends visible transcript or captions and metadata to Study AI.'
          : 'Title and description only. Open transcript or captions for context.'}
      </p>
      <div className="flex gap-1">
        <input
          className={field}
          aria-label="Question"
          placeholder="Ask about this lecture"
          maxLength={1000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button disabled={busy || !question.trim()} onClick={() => void act('ask')}>
          Ask AI
        </Button>
      </div>
      {answer && <p className="whitespace-pre-wrap break-words">{answer}</p>}
      <textarea
        className={field}
        aria-label="Lecture note"
        placeholder="Timestamped note"
        maxLength={4000}
        disabled={busy}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Button
        variant="primary"
        disabled={busy || !note.trim() || page.at === null}
        onClick={() => void act('note')}
      >
        Save to vault
      </Button>
      <p role="status">{busy ? 'Working…' : message}</p>
    </>
  )
}
