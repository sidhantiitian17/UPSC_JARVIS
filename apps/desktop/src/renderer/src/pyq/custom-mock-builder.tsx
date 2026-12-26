import { useLayoutEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { usePyqCustomInsightsText } from '../i18n/screens/pyq-custom-insights'
import { Button } from '../components/ui/button'

type Props = {
  paper: 'gs-paper-1' | 'csat'
  year: string
  node: string
  onStarted: () => void
  onStartPending?: (pending: boolean) => void
}
type MockPreview = {
  eligible: number
  can_start: boolean
  preview_id: string
  reason: string | null
}
type Quota = 5 | 10 | 20
type Rubric = 'negative_third' | 'no_penalty'

type BuilderMessage = { key: 'builderError' } | { detail: string }
function message(error: unknown): BuilderMessage | null {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail ? { detail } : null
  }
  return { key: 'builderError' }
}

export function CustomMockBuilder({
  paper,
  year,
  node,
  onStarted,
  onStartPending
}: Props): React.JSX.Element {
  const text = usePyqCustomInsightsText()
  const mounted = useRef(false)
  const starting = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState<Quota>(5)
  const [rubric, setRubric] = useState<Rubric>('negative_third')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ key: string; result: MockPreview }>()
  const [error, setError] = useState<BuilderMessage | null>(null)
  const params = new URLSearchParams({ paper, size: String(size), rubric })
  if (year) params.set('year', year)
  if (node) params.set('node', node)
  const key = params.toString()
  const current = preview?.key === key ? preview.result : undefined

  async function loadPreview(): Promise<void> {
    setBusy(true)
    setError(null)
    setPreview(undefined)
    try {
      const result = await api<MockPreview>('GET', `/pyq/explore/mock-preview?${key}`)
      if (mounted.current) setPreview({ key, result })
    } catch (failure) {
      if (mounted.current) setError(message(failure))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  async function start(): Promise<void> {
    if (starting.current || !current?.can_start) return
    starting.current = true
    onStartPending?.(true)
    setBusy(true)
    setError(null)
    try {
      await api('POST', '/pyq/explore/mocks', {
        paper,
        ...(year ? { year: Number(year) } : {}),
        ...(node ? { node } : {}),
        size,
        rubric,
        preview_id: current.preview_id
      })
      if (mounted.current) onStarted()
    } catch (failure) {
      if (mounted.current) {
        setPreview(undefined)
        setError(message(failure))
      }
    } finally {
      starting.current = false
      if (mounted.current) {
        setBusy(false)
        onStartPending?.(false)
      }
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-line p-3" aria-label={text('builder')}>
      <Button aria-expanded={open} onClick={() => setOpen(!open)} disabled={busy}>
        {text(open ? 'hideBuilder' : 'showBuilder')}
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">{text('builderIntro')}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label>
              {text('quota')}
              <select
                className="mt-1 block rounded-md border border-line bg-surface p-2"
                value={size}
                disabled={busy}
                onChange={(event) => {
                  const value = Number(event.target.value)
                  if (value === 5 || value === 10 || value === 20) setSize(value)
                }}
              >
                <option value={5}>{text('quotaOption', { size: 5 })}</option>
                <option value={10}>{text('quotaOption', { size: 10 })}</option>
                <option value={20}>{text('quotaOption', { size: 20 })}</option>
              </select>
            </label>
            <label>
              {text('rubric')}
              <select
                className="mt-1 block rounded-md border border-line bg-surface p-2"
                value={rubric}
                disabled={busy}
                onChange={(event) =>
                  setRubric(event.target.value === 'no_penalty' ? 'no_penalty' : 'negative_third')
                }
              >
                <option value="negative_third">{text('thirdPenalty')}</option>
                <option value="no_penalty">{text('noPenalty')}</option>
              </select>
            </label>
            <Button onClick={() => void loadPreview()} disabled={busy}>
              {text('preview')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void start()}
              disabled={busy || !current?.can_start}
            >
              {text('start')}
            </Button>
          </div>
          {busy && <p role="status">{text('checking')}</p>}
          {current && (
            <p role="status">
              {text('eligible', { eligible: current.eligible, size })} {current.reason}
            </p>
          )}
          {error && <p role="alert">{'detail' in error ? error.detail : text(error.key)}</p>}
        </>
      )}
    </section>
  )
}
