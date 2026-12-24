import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import manifest from './booklet-manifest.json'

type Edition = { id: string; label: string; digest: string }
const LIMIT = 64 * 1024 * 1024
const BookletViewer = lazy(() => import('./booklet-viewer'))

function readFile(file: File): { promise: Promise<ArrayBuffer>; cancel: () => void } {
  const reader = new FileReader()
  let rejectRead: (reason: Error) => void = () => undefined
  const release = (): void => {
    reader.onload = null
    reader.onerror = null
    reader.onabort = null
  }
  const promise = new Promise<ArrayBuffer>((resolve, reject) => {
    rejectRead = reject
    reader.onload = () => {
      const result = reader.result
      release()
      if (result instanceof ArrayBuffer) resolve(result)
      else reject(new Error('File could not be read.'))
    }
    reader.onerror = reader.onabort = () => {
      release()
      reject(new Error('File could not be read.'))
    }
    try {
      reader.readAsArrayBuffer(file)
    } catch (error) {
      release()
      reject(error)
    }
  })
  return {
    promise,
    cancel: () => {
      release()
      rejectRead(new Error('Local read cancelled.'))
      try {
        reader.abort()
      } catch {
        // The read is already invalidated; no stale result can proceed.
      }
    }
  }
}

export function BookletShelf({
  editions = manifest,
  onBack
}: {
  editions?: Edition[]
  onBack: () => void
}): React.JSX.Element {
  const [id, setId] = useState(editions[0].id)
  const [allowed, setAllowed] = useState(false)
  const [message, setMessage] = useState('No local file checked.')
  const [checked, setChecked] = useState<{
    bytes: ArrayBuffer
    editionId: string
    digest: string
  } | null>(null)
  const [open, setOpen] = useState(false)
  const generation = useRef(0)
  const activeRead = useRef<(() => void) | null>(null)
  useEffect(
    () => () => {
      generation.current += 1
      activeRead.current?.()
      activeRead.current = null
    },
    []
  )
  const edition = editions.find((item) => item.id === id)
  const reset = (): void => {
    generation.current += 1
    activeRead.current?.()
    activeRead.current = null
    setChecked(null)
    setOpen(false)
    setMessage('No local file checked.')
  }
  async function check(file: File): Promise<void> {
    reset()
    const ticket = generation.current
    if (!allowed || !edition) return
    if (file.size > LIMIT) {
      setMessage('Refused: PDF exceeds 64 MiB.')
      return
    }
    setMessage('Checking local bytes…')
    try {
      const read = readFile(file)
      activeRead.current = read.cancel
      const bytes = await read.promise
      if (ticket !== generation.current) return
      activeRead.current = null
      const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 5))
      const isPdf = String.fromCharCode(...header) === '%PDF-'
      if (!isPdf || bytes.byteLength > LIMIT) {
        if (ticket === generation.current) setMessage('Refused: not a bounded PDF.')
        return
      }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
      if (ticket === generation.current) {
        if (hex === edition.digest) setChecked({ bytes, editionId: edition.id, digest: hex })
        setMessage(
          hex === edition.digest
            ? 'Exact edition match. No scoring available.'
            : 'Refused: edition digest differs.'
        )
      }
    } catch {
      if (ticket === generation.current) {
        activeRead.current = null
        setMessage('Could not verify local file.')
      }
    }
  }
  const readable =
    allowed && checked && checked.editionId === edition?.id && checked.digest === edition?.digest
  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <Button
        onClick={() => {
          reset()
          onBack()
        }}
      >
        Back to PYQ Lab
      </Button>
      <h1 className="text-2xl font-semibold">Original booklet edition checker</h1>
      <p className="text-muted">
        22 edition references reported in the PR, not independently validated against UPSC. Choose
        your authorized local copy. A checked edition can be previewed locally. The app does not
        download, save, or score the paper.
      </p>
      <label>
        Paper edition
        <select
          aria-label="Paper edition"
          value={id}
          onChange={(e) => {
            reset()
            setAllowed(false)
            setId(e.target.value)
          }}
          className="ml-2 rounded border border-line bg-app-bg p-2"
        >
          {editions.map((item) => (
            <option value={item.id} key={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <p className="break-all text-sm text-muted">Pinned digest: {edition?.digest}</p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(e) => {
            reset()
            setAllowed(e.target.checked)
          }}
        />
        I am authorized to use this private local PDF.
      </label>
      <label>
        Local booklet PDF
        <input
          className="block"
          aria-label="Local booklet PDF"
          disabled={!allowed}
          type="file"
          accept=".pdf,application/pdf"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) void check(file)
          }}
        />
      </label>
      <p role="status">{message}</p>
      {readable &&
        checked &&
        (open ? (
          <>
            <Button onClick={reset}>Close checked original</Button>
            <Suspense fallback={<p>Loading local preview…</p>}>
              <BookletViewer bytes={checked.bytes} />
            </Suspense>
          </>
        ) : (
          <Button onClick={() => setOpen(true)}>Open checked original</Button>
        ))}
    </Card>
  )
}
