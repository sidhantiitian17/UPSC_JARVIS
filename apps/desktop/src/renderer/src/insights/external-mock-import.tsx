import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const PATH = '/insights/external-mocks'
const MAX_BYTES = 65_536
const HISTORY_PAGE = 20
type MockResult = components['schemas']['ExternalMockResult']
type MockHistory = components['schemas']['ExternalMockHistory']
type Preview = components['schemas']['ExternalMockPreview']
type Receipt = components['schemas']['ExternalMockSaveOut']
type Draft = { csv: string; preview: Preview }

function readCsv(file: File): Promise<string> {
  if (file.size > MAX_BYTES) return Promise.reject(new Error('Choose a CSV no larger than 64 KiB.'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the selected CSV.'))
    reader.onload = () => {
      try {
        if (reader.result === null || typeof reader.result === 'string') throw new Error()
        // Decode without substituting bad bytes. Preserve a UTF-8 BOM for the exact preview binding.
        resolve(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(reader.result))
      } catch {
        reject(new Error('Choose a valid UTF-8 CSV.'))
      }
    }
    reader.readAsArrayBuffer(file)
  })
}

function message(error: unknown, fallback: string): string {
  if (error instanceof ApiError && [409, 413, 415, 422].includes(error.status)) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string' && detail.length <= 256) return detail
  }
  return fallback
}

function ResultsTable({
  results,
  label
}: {
  results: MockResult[]
  label: string
}): React.JSX.Element {
  return (
    <div className="max-h-72 overflow-auto rounded-md border border-line">
      <table aria-label={label} className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr className="border-b border-line">
            <th scope="col" className="px-2 py-1.5">
              Date
            </th>
            <th scope="col" className="px-2 py-1.5">
              Practice set
            </th>
            <th scope="col" className="px-2 py-1.5 text-right">
              Score
            </th>
          </tr>
        </thead>
        <tbody>
          {results.map((result) => (
            <tr
              key={JSON.stringify([result.date, result.title, result.score, result.max_score])}
              className="border-b border-line last:border-0"
            >
              <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{result.date}</td>
              <td className="break-all px-2 py-1.5" dir="auto">
                {result.title}
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                {result.score} / {result.max_score}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ExternalMockImport(): React.JSX.Element {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [history, setHistory] = useState<MockResult[] | null>(null)
  const [visible, setVisible] = useState(HISTORY_PAGE)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const selection = useRef(0)
  const historyRequest = useRef(0)
  const savingRef = useRef(false)

  useEffect(
    () => () => {
      selection.current += 1
      historyRequest.current += 1
    },
    []
  )

  async function pick(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || savingRef.current) return
    const selected = ++selection.current
    setDraft(null)
    setStatus('')
    setError('')
    setPreviewing(true)
    try {
      const csv = await readCsv(file).catch((error: Error) => {
        if (selected === selection.current) setError(error.message)
        return null
      })
      if (csv === null || selected !== selection.current) return
      const preview = await api<Preview>('POST', PATH + '/preview', { csv })
      if (selected === selection.current) setDraft({ csv, preview })
    } catch (error) {
      if (selected === selection.current) setError(message(error, 'Could not preview the CSV.'))
    } finally {
      if (selected === selection.current) setPreviewing(false)
    }
  }

  function discard(): void {
    selection.current += 1
    setDraft(null)
    setError('')
    setPreviewing(false)
  }

  async function showHistory(): Promise<void> {
    const request = ++historyRequest.current
    setHistoryError('')
    setLoadingHistory(true)
    try {
      const value = await api<MockHistory>('GET', PATH)
      if (request === historyRequest.current) {
        setVisible(HISTORY_PAGE)
        setHistory(value.results)
      }
    } catch {
      if (request === historyRequest.current) setHistoryError('Could not refresh saved results.')
    } finally {
      if (request === historyRequest.current) setLoadingHistory(false)
    }
  }

  async function save(): Promise<void> {
    if (!draft || savingRef.current) return
    const selected = selection.current
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      const receipt = await api<Receipt>('POST', PATH + '/save', {
        csv: draft.csv,
        preview_token: draft.preview.preview_token
      })
      if (selected !== selection.current) return
      setDraft(null)
      setStatus(
        `Saved ${receipt.inserted_count} ${receipt.inserted_count === 1 ? 'result' : 'results'}. Skipped ${receipt.duplicate_count} duplicates.`
      )
      void showHistory()
    } catch (error) {
      if (selected !== selection.current) return
      if (error instanceof ApiError && error.status === 409) setDraft(null)
      setError(
        message(
          error,
          'We could not confirm the save. Refresh the ledger or retry; exact duplicates are skipped.'
        )
      )
    } finally {
      savingRef.current = false
      if (selected === selection.current) setSaving(false)
    }
  }

  return (
    <Card role="region" aria-label="External mock results" className="flex flex-col gap-3">
      <div>
        <h2 className="text-xl font-semibold">External mock results</h2>
        <p className="mt-1 text-sm text-muted">
          Bring in scores from your own practice sets. They stay on this PC and do not count toward
          XP or verified study. JARVIS does not use them to estimate UPSC marks.
        </p>
      </div>
      <div className="flex flex-col gap-2 rounded-md border-l-2 border-accent bg-app-bg p-3">
        <div className="text-sm">
          <strong>CSV columns</strong>
          <code className="mt-1 block break-all text-xs">date,title,score,max_score</code>
        </div>
        <p id="external-mock-file-help" className="text-xs text-muted">
          Dates: YYYY-MM-DD. Scores: up to two decimal places. Use UTF-8, up to 100 rows or 64 KiB.
        </p>
        <label htmlFor="external-mock-csv" className="text-sm font-medium">
          Choose CSV
        </label>
        <input
          id="external-mock-csv"
          type="file"
          accept=".csv,text/csv"
          aria-describedby="external-mock-file-help"
          disabled={saving}
          onChange={(event) => void pick(event)}
          className="max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-fg"
        />
      </div>
      {previewing && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status">Checking your CSV…</p>
          <Button variant="ghost" type="button" onClick={discard}>
            Discard preview
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
      {draft && (
        <section aria-label="Review before saving" className="space-y-2">
          <p className="text-sm">
            Review {draft.preview.results.length} unique rows before saving.{' '}
            {draft.preview.duplicate_count} repeated in the file;{' '}
            {draft.preview.already_saved_count} already in the ledger at preview time.
          </p>
          <p className="text-xs text-muted">
            Duplicate means the same date, title, score and maximum.
          </p>
          <ResultsTable results={draft.preview.results} label="Results to review" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={saving} onClick={() => void save()}>
              Save reviewed results
            </Button>
            <Button type="button" variant="ghost" disabled={saving} onClick={discard}>
              Discard preview
            </Button>
          </div>
        </section>
      )}
      <section aria-label="Local practice ledger" className="space-y-2 border-t border-line pt-3">
        <Button
          type="button"
          variant="secondary"
          disabled={loadingHistory || saving}
          onClick={() => void showHistory()}
        >
          {history === null ? 'Show saved results' : 'Refresh saved results'}
        </Button>
        {historyError && (
          <p role="alert" className="text-sm text-danger">
            {historyError}
          </p>
        )}
        {history?.length === 0 && <p className="text-sm text-muted">No external results saved.</p>}
        {!!history?.length && (
          <>
            <p className="text-sm text-muted">{history.length} saved results, newest date first.</p>
            <ResultsTable
              results={history.slice(0, visible)}
              label="Saved external practice results"
            />
            {visible < history.length && (
              <Button
                variant="ghost"
                type="button"
                onClick={() => setVisible((count) => count + HISTORY_PAGE)}
              >
                Show more results
              </Button>
            )}
          </>
        )}
        <p className="text-xs text-muted">
          Settings → Privacy can remove this ledger. Original CSVs and existing backups stay.
        </p>
      </section>
    </Card>
  )
}
