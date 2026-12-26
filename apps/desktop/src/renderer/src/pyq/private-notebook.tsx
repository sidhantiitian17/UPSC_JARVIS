import { useEffect, useState } from 'react'
import {
  ApiError,
  deletePyqNotebook,
  getPyqNotebook,
  openPyqNotebookQuestion,
  savePyqNotebook,
  type PyqNotebookEntry,
  type PyqNotebookQuestion
} from '../api/client'
import { usePyqNotebookThemesText } from '../i18n/screens/pyq-notebook-themes'
import { Button } from '../components/ui/button'

type Selection = { id: string; revision?: string }
type NotebookError = 'notebookChanged' | 'notebookError'
const message = (error: unknown): NotebookError =>
  error instanceof ApiError && (error.status === 409 || error.status === 404)
    ? 'notebookChanged'
    : 'notebookError'

function NotebookQuestion({
  selection,
  onBack
}: {
  selection: Selection
  onBack: () => void
}): React.JSX.Element {
  const text = usePyqNotebookThemesText()
  const [question, setQuestion] = useState<PyqNotebookQuestion | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState<NotebookError | ''>('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void openPyqNotebookQuestion(selection.id, selection.revision)
      .then((q) => {
        if (live) {
          setQuestion(q)
          setNote(q.entry?.note ?? '')
        }
      })
      .catch((e: unknown) => {
        if (live) setError(message(e))
      })
    return () => {
      live = false
    }
  }, [selection])
  async function save(): Promise<void> {
    if (!question || busy) return
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const result = await savePyqNotebook(selection.id, {
        revision: question.revision,
        token: question.entry?.token ?? null,
        note
      })
      setQuestion(result)
      setNote(result.entry?.note ?? '')
      setSaved(true)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex max-w-3xl flex-col gap-4" aria-label={text('notebookQuestion')}>
      <div>
        <Button onClick={onBack} disabled={busy}>
          {text('back')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {text(error)}
        </p>
      )}
      {!question && !error && <p role="status">{text('opening')}</p>}
      {question && (
        <>
          <h1 className="text-2xl font-semibold">
            {text('notebookLabel', {
              year: question.year,
              phase: question.phase,
              paper: question.paper,
              number: question.number
            })}
          </h1>
          <p className="whitespace-pre-wrap">{question.stem || text('noText')}</p>
          {question.options.length > 0 && (
            <ol type="a" className="list-[lower-alpha] space-y-1 pl-6">
              {question.options.map((option, index) => (
                <li key={index}>{option}</li>
              ))}
            </ol>
          )}
          <p className="break-words text-sm text-muted">
            {text('source', { source: question.source_url ?? text('notRecorded') })}
            {question.page != null && text('page', { page: question.page })}
          </p>
          <label className="flex flex-col gap-2">
            {text('privateNote')}
            <textarea
              className="rounded border border-line bg-app-bg p-2"
              rows={4}
              maxLength={1000}
              value={note}
              disabled={busy}
              onChange={(e) => {
                setNote(e.target.value)
                setSaved(false)
              }}
            />
          </label>
          <div>
            <Button variant="primary" onClick={() => void save()} disabled={busy}>
              {text(question.entry ? 'saveNote' : 'saveBookmark')}
            </Button>
          </div>
          {saved && <p role="status">{text('notebookSaved')}</p>}
        </>
      )}
    </section>
  )
}

export function PrivateNotebook({
  onBack,
  initialQuestionId
}: {
  onBack: () => void
  initialQuestionId?: string
}): React.JSX.Element {
  const text = usePyqNotebookThemesText()
  const [selection, setSelection] = useState<Selection | null>(
    initialQuestionId ? { id: initialQuestionId } : null
  )
  const [entries, setEntries] = useState<PyqNotebookEntry[] | null>(null)
  const [error, setError] = useState<NotebookError | ''>('')
  const [removing, setRemoving] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (selection) return
    let live = true
    void getPyqNotebook()
      .then((rows) => {
        if (live) setEntries(rows)
      })
      .catch((e: unknown) => {
        if (live) setError(message(e))
      })
    return () => {
      live = false
    }
  }, [selection])
  async function remove(entry: PyqNotebookEntry): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await deletePyqNotebook(entry)
      setEntries((rows) => rows?.filter((row) => row.token !== entry.token) ?? null)
      setRemoving('')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  if (selection) {
    return (
      <NotebookQuestion
        selection={selection}
        onBack={() => {
          if (initialQuestionId && !selection.revision) onBack()
          else {
            setEntries(null)
            setError('')
            setSelection(null)
          }
        }}
      />
    )
  }
  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <div>
        <Button onClick={onBack}>{text('backLab')}</Button>
      </div>
      <h1 className="text-2xl font-semibold">{text('notebook')}</h1>
      <p className="text-sm text-muted">{text('notebookIntro')}</p>
      {error && (
        <p role="alert" className="text-danger">
          {text(error)}
        </p>
      )}
      {!entries && !error && <p role="status">{text('loadingBookmarks')}</p>}
      {entries?.length === 0 && <p>{text('noBookmarks')}</p>}
      <ul className="flex flex-col gap-3">
        {entries?.map((entry) => (
          <li
            key={entry.token}
            className="flex flex-wrap items-center gap-2 rounded border border-line p-3"
          >
            <div className="mr-auto min-w-0">
              <p className="font-medium">
                {text('notebookLabel', {
                  year: entry.year,
                  phase: entry.phase,
                  paper: entry.paper,
                  number: entry.number
                })}
              </p>
              {entry.stale ? (
                <p className="text-sm text-muted">{text('staleBookmark')}</p>
              ) : (
                entry.note && (
                  <p className="whitespace-pre-wrap break-words text-sm text-muted">{entry.note}</p>
                )
              )}
            </div>
            {!entry.stale && (
              <Button
                onClick={() => setSelection({ id: entry.question_id, revision: entry.revision })}
              >
                {text('openQuestion')}
              </Button>
            )}
            {removing === entry.token ? (
              <>
                <Button onClick={() => void remove(entry)} disabled={busy}>
                  {text('confirmDelete')}
                </Button>
                <Button onClick={() => setRemoving('')} disabled={busy}>
                  {text('cancel')}
                </Button>
              </>
            ) : (
              <Button onClick={() => setRemoving(entry.token)} disabled={busy}>
                {text('deleteBookmark')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
