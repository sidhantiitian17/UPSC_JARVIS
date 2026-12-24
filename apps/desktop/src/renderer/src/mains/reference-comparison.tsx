import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { ReferencePdf } from './reference-pdf'
import type { Attempt } from './attempt-forms'
import type { CheckedPassage } from '../reader/checked-source'

const MAX_FILE_BYTES = 32_000
const MAX_PASSAGE_LENGTH = 8_000
const INVALID_FILE = 'Choose a valid UTF-8 plain-text file.'

function referenceProblem(value: string): string {
  if (value.length > MAX_PASSAGE_LENGTH) return 'Keep your passage to 8,000 characters or fewer.'
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) {
      return 'Use plain text without binary or control characters.'
    }
  }
  return ''
}

function AnswerColumn({
  heading,
  content
}: {
  heading: string
  content: string
}): React.JSX.Element {
  const headingId = useId()
  return (
    <article aria-labelledby={headingId} className="min-w-0 border-t border-line pt-2">
      <h4 id={headingId} className="font-semibold">
        {heading}
      </h4>
      <p className="text-xs text-muted" aria-label={heading + ' structure'}>
        {content.trim() ? content.trim().split(/\s+/).length : 0} whitespace-delimited words ·{' '}
        {content.trim() ? content.trim().split(/\r?\n\s*\r?\n/).length : 0} blank-line-separated
        paragraphs
      </p>
      <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{content}</p>
    </article>
  )
}

export function ReferenceComparison({
  attempt
}: {
  attempt: Pick<Attempt, 'id' | 'revision' | 'status' | 'answer'>
}): React.JSX.Element {
  const answer = attempt.answer
  const [open, setOpen] = useState(false)
  const [permitted, setPermitted] = useState(false)
  const [passage, setPassage] = useState('')
  const [compared, setCompared] = useState(false)
  const [pdfMode, setPdfMode] = useState(false)
  const [pdfResult, setPdfResult] = useState<{ passage: CheckedPassage; title: string } | null>(
    null
  )
  const [note, setNote] = useState('')
  const clearPdfResult = (): void => {
    setPdfResult(null)
    setNote('')
  }
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const pendingRead = useRef<FileReader | null>(null)

  useEffect(() => {
    return () => {
      const reader = pendingRead.current
      pendingRead.current = null
      reader?.abort()
    }
  }, [])

  function cancelRead(): void {
    const reader = pendingRead.current
    pendingRead.current = null
    reader?.abort()
    setReading(false)
  }

  function clearPassage(): void {
    cancelRead()
    setPassage('')
    setCompared(false)
    clearPdfResult()
    setError('')
  }

  function editPassage(text: string): void {
    if (!permitted) return
    cancelRead()
    const problem = referenceProblem(text)
    setError(problem)
    setPassage(problem ? '' : text)
    setCompared(false)
  }

  function loadFile(file: File): void {
    if (!permitted) return
    clearPassage()
    if (file.size > MAX_FILE_BYTES) {
      setError('Choose a text file of 32 KB or less.')
      return
    }
    if (!file.name.toLowerCase().endsWith('.txt') || file.size === 0) {
      setError(INVALID_FILE)
      return
    }
    const reader = new FileReader()
    pendingRead.current = reader
    setReading(true)

    function settleRead(): boolean {
      if (pendingRead.current !== reader) return false
      pendingRead.current = null
      setReading(false)
      return true
    }

    reader.onload = () => {
      if (!settleRead()) return
      try {
        const result = reader.result
        if (!result || typeof result === 'string') {
          setError(INVALID_FILE)
          return
        }
        const text = new TextDecoder('utf-8', { fatal: true })
          .decode(result)
          .replace(/\r\n?/g, '\n')
        const problem = referenceProblem(text)
        if (!text.trim() || problem) {
          setError(problem || INVALID_FILE)
          return
        }
        setPassage(text)
      } catch {
        setError(INVALID_FILE)
      }
    }
    const reportReadError = (): void => {
      if (settleRead()) {
        setError('Could not read that text file. Choose it again or paste the passage.')
      }
    }
    reader.onerror = reportReadError
    try {
      reader.readAsArrayBuffer(file)
    } catch {
      reportReadError()
    }
  }

  return (
    <section aria-label="Reference comparison" className="mt-4 border-t border-line pt-3">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        onClick={() => {
          clearPassage()
          setPermitted(false)
          setPdfMode(false)
          setOpen(!open)
        }}
      >
        {open ? 'Close reference comparison' : 'Compare with a reference'}
      </Button>
      {open && (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-muted">
            Compare your submitted answer with text you supply. The reference is not verified, and
            answers are not graded here. Your reference stays on this screen until you clear it or
            leave.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={permitted}
              onChange={(event) => {
                if (!event.target.checked) {
                  clearPassage()
                  setPdfMode(false)
                }
                setPermitted(event.target.checked)
              }}
            />
            This text is mine or authorized for my private use.
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={pdfMode}
              disabled={!permitted}
              onChange={(event) => {
                clearPassage()
                setPdfMode(event.target.checked)
              }}
            />
            Select a reference paragraph from my local Library PDF instead
          </label>
          {permitted && pdfMode ? (
            <ReferencePdf
              key={attempt.id + ':' + attempt.revision}
              attempt={attempt}
              onCompare={setPdfResult}
              onClear={clearPdfResult}
            />
          ) : (
            <>
              <label className="block text-sm font-medium">
                Choose a local text file
                <input
                  type="file"
                  accept=".txt"
                  disabled={!permitted}
                  className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm disabled:opacity-50"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (file) loadFile(file)
                  }}
                />
              </label>
              <label className="block text-sm font-medium">
                Reference passage
                <textarea
                  rows={4}
                  spellCheck={false}
                  autoComplete="off"
                  className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm disabled:opacity-50"
                  disabled={!permitted}
                  value={passage}
                  onChange={(event) => editPassage(event.target.value)}
                />
              </label>
              {reading && (
                <p role="status" className="text-sm">
                  Reading text on this device…
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  disabled={!permitted || reading || !passage.trim()}
                  onClick={() => {
                    if (permitted && !reading && passage.trim()) setCompared(true)
                  }}
                >
                  Compare answers
                </Button>
                <Button
                  type="button"
                  disabled={!passage && !reading && !error}
                  onClick={clearPassage}
                >
                  Clear reference
                </Button>
              </div>
            </>
          )}
          {permitted && (compared || pdfResult) && (
            <>
              {pdfResult && (
                <p className="text-xs [overflow-wrap:anywhere]">
                  Local edition checked at comparison · {pdfResult.title} · page{' '}
                  {pdfResult.passage.page} · paragraph {pdfResult.passage.ordinal + 1} · saved
                  answer revision {attempt.revision}. Not proof of authorship, source accuracy or
                  official topper status.
                </p>
              )}
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
                <AnswerColumn heading="Your submitted answer" content={answer} />
                <AnswerColumn
                  heading="Your reference passage"
                  content={pdfResult?.passage.quote ?? passage}
                />
              </div>
              <p className="text-xs text-muted">
                Structural counts only. No semantic improvement, quality or grade is inferred.
              </p>
              {pdfResult && (
                <label className="block text-sm">
                  Private comparison annotation (not saved)
                  <textarea
                    aria-label="Private comparison annotation (not saved)"
                    className="mt-1 w-full min-w-0 rounded border border-line bg-surface p-2"
                    maxLength={1000}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
