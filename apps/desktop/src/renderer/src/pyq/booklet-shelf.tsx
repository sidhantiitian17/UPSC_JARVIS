import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { usePyqBookletText } from '../i18n/screens/pyq-booklet'
import manifest from './booklet-manifest.json'
import { readLocalPdfFile } from './local-pdf-read'

type Edition = { id: string; label: string; digest: string }
const LIMIT = 64 * 1024 * 1024
type ShelfMessage =
  | 'shelfIdle'
  | 'shelfLimit'
  | 'shelfChecking'
  | 'shelfNotPdf'
  | 'shelfMatched'
  | 'shelfMismatch'
  | 'shelfFailed'
const BookletViewer = lazy(() => import('./booklet-viewer'))

export function BookletShelf({
  editions = manifest,
  onBack
}: {
  editions?: Edition[]
  onBack: () => void
}): React.JSX.Element {
  const text = usePyqBookletText()
  const [id, setId] = useState(editions[0].id)
  const [allowed, setAllowed] = useState(false)
  const [message, setMessage] = useState<ShelfMessage>('shelfIdle')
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
    setMessage('shelfIdle')
  }
  async function check(file: File): Promise<void> {
    reset()
    const ticket = generation.current
    if (!allowed || !edition) return
    if (file.size > LIMIT) {
      setMessage('shelfLimit')
      return
    }
    setMessage('shelfChecking')
    try {
      const read = readLocalPdfFile(file)
      activeRead.current = read.cancel
      const bytes = await read.promise
      if (ticket !== generation.current) return
      activeRead.current = null
      const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 5))
      const isPdf = String.fromCharCode(...header) === '%PDF-'
      if (!isPdf || bytes.byteLength > LIMIT) {
        if (ticket === generation.current) setMessage('shelfNotPdf')
        return
      }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
      if (ticket === generation.current) {
        if (hex === edition.digest) setChecked({ bytes, editionId: edition.id, digest: hex })
        setMessage(hex === edition.digest ? 'shelfMatched' : 'shelfMismatch')
      }
    } catch {
      if (ticket === generation.current) {
        activeRead.current = null
        setMessage('shelfFailed')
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
        {text('back')}
      </Button>
      <h1 className="text-2xl font-semibold">{text('heading')}</h1>
      <p className="text-muted">{text('intro')}</p>
      <label>
        {text('edition')}
        <select
          aria-label={text('edition')}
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
      <p className="break-all text-sm text-muted">
        {text('digest', { digest: edition?.digest ?? '' })}
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(e) => {
            reset()
            setAllowed(e.target.checked)
          }}
        />
        {text('authorize')}
      </label>
      <label>
        {text('upload')}
        <input
          className="block"
          aria-label={text('upload')}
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
      <p role="status">{text(message)}</p>
      {readable &&
        checked &&
        (open ? (
          <>
            <Button onClick={reset}>{text('close')}</Button>
            <Suspense fallback={<p>{text('loading')}</p>}>
              <BookletViewer bytes={checked.bytes} />
            </Suspense>
          </>
        ) : (
          <Button onClick={() => setOpen(true)}>{text('open')}</Button>
        ))}
    </Card>
  )
}
