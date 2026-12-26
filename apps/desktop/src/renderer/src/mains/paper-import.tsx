import { useLocale } from '../i18n/locale-context'
import { MAINS_ARCHIVE_MESSAGES, type MainsArchiveMessageKey } from '../i18n/screens/mains-archive'
import { screenText } from '../i18n/screens/types'
import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api, listDocuments, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import type { ArchiveSlot } from './mains-archive-index'
import { announceBankChange, printedWords, type BankPaper } from './bank-meta'

type Schemas = components['schemas']
type Paper = Schemas['PaperQuestions']
type Item = Schemas['PaperQuestion']
const PATH = '/mains/questions/import'
const field = 'mt-1 block w-full rounded-lg border border-line bg-surface p-2 text-sm'

function Review({
  item,
  busy,
  onOpenPage,
  onSave
}: {
  item: Item
  busy: boolean
  onOpenPage: () => void
  onSave: (entry: { prompt: string; topic: string; marks: 10 | 15; word_limit: number }) => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsArchiveMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_ARCHIVE_MESSAGES, locale, key, vars)
  const [prompt, setPrompt] = useState(item.text)
  const [topic, setTopic] = useState(item.topic_title ?? '')
  const [marks, setMarks] = useState<10 | 15 | null>(
    item.marks === 10 || item.marks === 15 ? item.marks : null
  )
  const [limit, setLimit] = useState(item.word_limit ? String(item.word_limit) : '')
  const [checked, setChecked] = useState(false)
  const words = limit.trim() ? Number(limit) : marks ? printedWords(marks) : 0
  const ready = checked && !!prompt.trim() && !!topic.trim() && !!marks && !busy
  return (
    <form
      className="mt-3 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready || !marks) return
        // An untouched suggestion is saved as the syllabus topic itself, not as its title.
        const linked = item.topic_id && topic === item.topic_title ? item.topic_id : topic.trim()
        onSave({ prompt: prompt.trim(), topic: linked, marks, word_limit: words })
      }}
    >
      <label className="text-sm font-medium">
        {m('importText', { number: item.number })}
        <textarea
          className={field}
          rows={5}
          maxLength={2000}
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value)
            setChecked(false)
          }}
        />
      </label>
      <label className="text-sm font-medium">
        {m('importTopic', { number: item.number })}
        <input
          className={field}
          maxLength={item.topic_title && topic === item.topic_title ? undefined : 80}
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
        />
        {item.topic_title && (
          <span className="mt-1 block font-normal text-muted">{m('importTopicSuggestion')}</span>
        )}
      </label>
      <div className="grid gap-3 min-[610px]:grid-cols-2">
        <label className="text-sm font-medium">
          {m('importMarks', { number: item.number })}
          <select
            className={field}
            value={marks ?? ''}
            onChange={(event) => {
              const value = Number(event.target.value)
              setMarks(value === 10 || value === 15 ? value : null)
              setChecked(false)
            }}
          >
            <option value="">{m('importChoose')}</option>
            <option value="10">{m('import10')}</option>
            <option value="15">{m('import15')}</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          {m('importLimit', { number: item.number })}
          <input
            className={field}
            type="number"
            min={50}
            max={1000}
            value={limit}
            placeholder={marks ? `${printedWords(marks)}` : ''}
            onChange={(event) => {
              setLimit(event.target.value)
              setChecked(false)
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onOpenPage}>{m('importOpenPage', { page: item.page })}</Button>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          {m('importCompared')}
        </label>
      </div>
      <Button className="self-start" type="submit" variant="primary" disabled={!ready}>
        {m('importSave', { number: item.number })}
      </Button>
    </form>
  )
}

/** Questions out of an official paper the owner has in the Library. Nothing is downloaded. */
export function PaperImport({ slot }: { slot: ArchiveSlot }): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsArchiveMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_ARCHIVE_MESSAGES, locale, key, vars)
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [doc, setDoc] = useState(0)
  const [typed, setTyped] = useState('')
  const [paper, setPaper] = useState<Paper | null>(null)
  const [open, setOpen] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<
    | { key: MainsArchiveMessageKey; vars?: Record<string, string | number> }
    | { text: string }
    | null
  >(null)
  const messageText =
    message === null ? '' : 'text' in message ? message.text : m(message.key, message.vars)
  const { requestReader } = useGate()

  const source_url = slot.source?.url ?? typed.trim()
  const chosen = {
    document_id: doc,
    year: slot.year,
    paper: slot.slot as BankPaper,
    choice: slot.choice,
    source_url
  }
  const run = async (
    work: () => Promise<void>,
    fallback: MainsArchiveMessageKey
  ): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      await work()
    } catch (error) {
      const detail =
        error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
      setMessage(typeof detail === 'string' ? { text: detail } : { key: fallback })
    } finally {
      setBusy(false)
    }
  }
  const save = (item: Item, entry: object): void => {
    if (!paper) return
    void run(async () => {
      const saved = await api<Schemas['MainsQuestionOut']>('POST', PATH, {
        ...chosen,
        document_sha256: paper.document_sha256,
        number: item.number,
        page: item.page,
        ...entry,
        confirmed: true
      })
      setPaper({
        ...paper,
        questions: paper.questions.map((q) =>
          q.number === item.number ? { ...q, saved_id: saved.id } : q
        )
      })
      setOpen('')
      setMessage({ key: 'importSaved', vars: { number: item.number } })
      announceBankChange()
    }, 'importSaveError')
  }

  return (
    <section
      aria-label={m('importRegion')}
      className="flex flex-col gap-3 rounded border border-line p-3"
    >
      {docs === null ? (
        <Button
          className="self-start"
          disabled={busy}
          onClick={() => void run(async () => setDocs(await listDocuments()), 'importLoadError')}
        >
          {m('importOpen')}
        </Button>
      ) : (
        <>
          <h4 className="font-medium">{m('importHeading')}</h4>
          <p className="text-sm text-muted">{m('importIntro')}</p>
          <label className="text-sm font-medium">
            {m('importDocument')}
            <select
              className={field}
              value={doc}
              disabled={busy}
              onChange={(event) => {
                setDoc(Number(event.target.value))
                setPaper(null)
                setMessage(null)
              }}
            >
              <option value={0}>{m('importChooseLibrary')}</option>
              {docs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          {!slot.source && (
            <label className="text-sm font-medium">
              {m('importAddress')}
              <input
                className={field}
                type="url"
                placeholder="https://www.upsc.gov.in/….pdf"
                value={typed}
                disabled={busy}
                onChange={(event) => {
                  setTyped(event.target.value)
                  setPaper(null)
                }}
              />
            </label>
          )}
          <Button
            className="self-start"
            disabled={busy || !doc || !source_url}
            onClick={() =>
              void run(async () => {
                setPaper(null)
                setPaper(await api<Paper>('POST', `${PATH}/preview`, chosen))
              }, 'importReadError')
            }
          >
            {busy ? m('importWorking') : m('importRead')}
          </Button>
          {paper && (
            <>
              <p className="text-sm">
                {paper.questions.length === 0
                  ? m('importEmpty')
                  : m('importCounts', {
                      found: paper.questions.length,
                      saved: paper.questions.filter((q) => q.saved_id).length
                    })}{' '}
                {paper.recorded_edition ? m('importHashMatch') : m('importNoHash')}
              </p>
              {paper.missing.length > 0 && (
                <p className="text-sm">
                  {m('importMissing', { numbers: paper.missing.join(', ') })}
                </p>
              )}
              {paper.pages_without_text.length > 0 && (
                <p className="text-sm">
                  {m('importNoText', { pages: paper.pages_without_text.join(', ') })}
                </p>
              )}
              <ul className="flex flex-col gap-2">
                {paper.questions.map((item) => (
                  <li key={item.number} className="rounded-lg border border-line p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 text-sm wrap-anywhere">
                        <strong>{item.number}.</strong>{' '}
                        {open === item.number ? '' : item.text.slice(0, 160)}
                        <span className="block text-muted">
                          {item.marks === null
                            ? m('importMarksUnknown')
                            : m('importMarksValue', { marks: item.marks })}
                          {item.word_limit ? m('importWordsValue', { words: item.word_limit }) : ''}{' '}
                          {m('importPage', { page: item.page })}
                          {item.read_by_ocr ? m('importOcr') : ''}
                        </span>
                      </p>
                      {item.saved_id ? (
                        <span className="text-sm">{m('importInBank')}</span>
                      ) : item.timed ? (
                        <Button
                          disabled={busy}
                          aria-expanded={open === item.number}
                          onClick={() => setOpen(open === item.number ? '' : item.number)}
                        >
                          {m(open === item.number ? 'importCloseQuestion' : 'importCheckQuestion', {
                            number: item.number
                          })}
                        </Button>
                      ) : (
                        <span className="text-sm text-muted">{m('importTimerLimit')}</span>
                      )}
                    </div>
                    {open === item.number && !item.saved_id && (
                      <Review
                        item={item}
                        busy={busy}
                        onOpenPage={() =>
                          requestReader({ documentId: paper.document_id, page: item.page })
                        }
                        onSave={(entry) => save(item, entry)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {messageText && (
        <p role="status" className="text-sm">
          {messageText}
        </p>
      )}
    </section>
  )
}
