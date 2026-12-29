import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { addDocument, api, ApiError } from '../api/client'
import { dispatchBackgroundTask } from '../background-progress/progress-context'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export default function OfficialDownloads(): React.JSX.Element {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<components['schemas']['OfficialReceipt']>()
  const [added, setAdded] = useState('')

  async function download(): Promise<void> {
    if (busy || !url.trim()) return
    const targetUrl = url.trim()
    const fileName = targetUrl.split('/').pop() || 'Official PDF'
    const taskId = `official:${targetUrl}`
    const startedAt = Date.now()
    setBusy(true)
    setError('')
    setAdded('')
    setReceipt(undefined)
    dispatchBackgroundTask({
      id: taskId,
      kind: 'official-download',
      title: `Downloading ${fileName}`,
      state: 'running',
      startedAt,
      updatedAt: startedAt,
      current: 0,
      total: null,
      unit: 'files',
      phase: 'Downloading PDF',
      closeBehavior: 'stops'
    })
    try {
      const result = await api<components['schemas']['OfficialReceipt']>(
        'POST',
        '/library/official-downloads',
        { url: targetUrl }
      )
      setReceipt(result)
      dispatchBackgroundTask({
        id: taskId,
        kind: 'official-download',
        title: `Downloading ${fileName}`,
        state: 'completed',
        startedAt,
        updatedAt: Date.now(),
        current: 1,
        total: 1,
        unit: 'files',
        closeBehavior: 'stops'
      })
    } catch (e) {
      const msg =
        e instanceof ApiError && e.status === 422
          ? 'Use an approved HTTPS directory and direct PDF link without a query or fragment.'
          : 'Download failed. Check the direct PDF link, size and connection.'
      setError(msg)
      dispatchBackgroundTask({
        id: taskId,
        kind: 'official-download',
        title: `Downloading ${fileName}`,
        state: 'failed',
        startedAt,
        updatedAt: Date.now(),
        current: 0,
        total: null,
        unit: 'files',
        closeBehavior: 'stops',
        error: msg
      })
    } finally {
      setBusy(false)
    }
  }

  async function index(): Promise<void> {
    if (!receipt || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await addDocument(receipt.path)
      setAdded(
        result.duplicate
          ? 'Already in library.'
          : 'Added to library. Reopen Study to refresh the list.'
      )
    } catch {
      setError('Saved, but could not add this PDF to the library.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3 text-sm">
      <h2 className="text-xl font-semibold">Official downloads</h2>
      <p>
        Save one public PDF and its dated receipt locally. Direct HTTPS only · 50 MiB maximum · no
        redirects.
      </p>
      <details className="text-muted break-all">
        <summary>Approved directories</summary>
        <ul>
          <li>NCERT · ncert.nic.in/textbook/pdf/</li>
          <li>Economic Survey · www.indiabudget.gov.in/economicsurvey/</li>
          <li>Budget · www.indiabudget.gov.in/doc/</li>
          <li>ARC · darpg.gov.in/sites/default/files/</li>
          <li>PIB · static.pib.gov.in/WriteReadData/</li>
        </ul>
      </details>
      <label className="block">
        Direct PDF URL
        <input
          type="url"
          className="mt-1 w-full rounded-lg border border-line bg-app-bg p-2"
          value={url}
          disabled={busy}
          onChange={(e) => setUrl(e.currentTarget.value)}
        />
      </label>
      <Button disabled={busy || !url.trim()} onClick={() => void download()}>
        Download PDF
      </Button>
      {busy && <p role="status">Working…</p>}
      {receipt && (
        <div className="space-y-2 break-all">
          <p>
            {receipt.source} · Retrieved {receipt.retrieved_at}
          </p>
          <p>{receipt.url}</p>
          <p>Saved to {receipt.path}</p>
          <p className="font-mono">SHA-256 · {receipt.sha256}</p>
          {added ? (
            <p role="status">{added}</p>
          ) : (
            <Button disabled={busy} onClick={() => void index()}>
              Add to library
            </Button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </Card>
  )
}
