import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, listDocuments, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import type { ArchiveSlot } from './mains-archive-index'
import { announceBankChange, printedWords, problem, type BankPaper } from './bank-meta'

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
        Text of question {item.number}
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
        Topic of question {item.number}
        <input
          className={field}
          maxLength={item.topic_title && topic === item.topic_title ? undefined : 80}
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
        />
        {item.topic_title && (
          <span className="mt-1 block font-normal text-muted">
            Suggested from shared words. Change it if it does not fit.
          </span>
        )}
      </label>
      <div className="grid gap-3 min-[610px]:grid-cols-2">
        <label className="text-sm font-medium">
          Marks of question {item.number}
          <select
            className={field}
            value={marks ?? ''}
            onChange={(event) => {
              const value = Number(event.target.value)
              setMarks(value === 10 || value === 15 ? value : null)
              setChecked(false)
            }}
          >
            <option value="">Choose</option>
            <option value="10">10 marks · 7 minutes</option>
            <option value="15">15 marks · 11 minutes</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          Word limit of question {item.number}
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
        <Button onClick={onOpenPage}>Open page {item.page} of the PDF</Button>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          I compared the text, marks and word limit with the PDF.
        </label>
      </div>
      <Button className="self-start" type="submit" variant="primary" disabled={!ready}>
        Save question {item.number}
      </Button>
    </form>
  )
}

/** Questions out of an official paper the owner has in the Library. Nothing is downloaded. */
export function PaperImport({ slot }: { slot: ArchiveSlot }): React.JSX.Element {
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [doc, setDoc] = useState(0)
  const [typed, setTyped] = useState('')
  const [paper, setPaper] = useState<Paper | null>(null)
  const [open, setOpen] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const { requestReader } = useGate()

  const source_url = slot.source?.url ?? typed.trim()
  const chosen = {
    document_id: doc,
    year: slot.year,
    paper: slot.slot as BankPaper,
    choice: slot.choice,
    source_url
  }
  const run = async (work: () => Promise<void>, fallback: string): Promise<void> => {
    setBusy(true)
    setMessage('')
    try {
      await work()
    } catch (error) {
      setMessage(problem(error, fallback))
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
      setMessage(`Question ${item.number} is in your bank.`)
      announceBankChange()
    }, 'The question could not be saved. Your text is still here.')
  }

  return (
    <section
      aria-label="Import questions from this paper"
      className="flex flex-col gap-3 rounded border border-line p-3"
    >
      {docs === null ? (
        <Button
          className="self-start"
          disabled={busy}
          onClick={() =>
            void run(async () => setDocs(await listDocuments()), 'Your Library could not load.')
          }
        >
          Import questions into my bank
        </Button>
      ) : (
        <>
          <h4 className="font-medium">Questions from this paper</h4>
          <p className="text-sm text-muted">
            Download the paper yourself from its official address and add the PDF to your Library.
            The app reads that file and proposes questions. You confirm each one before it is saved.
          </p>
          <label className="text-sm font-medium">
            PDF of this paper
            <select
              className={field}
              value={doc}
              disabled={busy}
              onChange={(event) => {
                setDoc(Number(event.target.value))
                setPaper(null)
                setMessage('')
              }}
            >
              <option value={0}>Choose from Library</option>
              {docs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          {!slot.source && (
            <label className="text-sm font-medium">
              Official address of the PDF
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
              }, 'This PDF could not be read.')
            }
          >
            {busy ? 'Working…' : 'Read questions'}
          </Button>
          {paper && (
            <>
              <p className="text-sm">
                {paper.questions.length === 0
                  ? 'No numbered question was found. Type the questions into the bank yourself.'
                  : `${paper.questions.length} found, ${paper.questions.filter((q) => q.saved_id).length} in your bank.`}{' '}
                {paper.recorded_edition
                  ? 'The file matches the hash recorded for this paper.'
                  : 'No hash is recorded for this paper, so check that the file is the right one.'}
              </p>
              {paper.missing.length > 0 && (
                <p className="text-sm">Not found: question {paper.missing.join(', ')}.</p>
              )}
              {paper.pages_without_text.length > 0 && (
                <p className="text-sm">
                  Without text: page {paper.pages_without_text.join(', ')}. Read them with OCR in
                  the Library first.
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
                          {item.marks === null ? 'marks not read' : `${item.marks} marks`}
                          {item.word_limit ? ` · ${item.word_limit} words` : ''} · page {item.page}
                          {item.read_by_ocr ? ' · read by OCR, expect mistakes' : ''}
                        </span>
                      </p>
                      {item.saved_id ? (
                        <span className="text-sm">In your bank</span>
                      ) : item.timed ? (
                        <Button
                          disabled={busy}
                          aria-expanded={open === item.number}
                          onClick={() => setOpen(open === item.number ? '' : item.number)}
                        >
                          {open === item.number ? 'Close' : 'Check'} question {item.number}
                        </Button>
                      ) : (
                        <span className="text-sm text-muted">
                          The bank has timers for 10 and 15 marks only
                        </span>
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
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
