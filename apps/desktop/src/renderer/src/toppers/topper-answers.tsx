import { useEffect, useId, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Browse } from './browse'
import { ByQuestion } from './by-question'
import { MyCopies } from './my-copies'
import { base, count, date, link, reason, type Status } from './shared'

const POLL_MS = 700
const TABS = [
  ['toppers', 'Toppers'],
  ['question', 'By question'],
  ['mine', 'My copies']
] as const
const mb = (bytes: number): number => Math.round(bytes / 1e6)

export function TopperAnswers(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Topper&apos;s answers</h2>
          <p className="text-sm text-muted">
            Published Mains copies, filed by topper, rank and year.
          </p>
        </div>
        <Button
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Open'} topper's answers`}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close' : 'Open'}
        </Button>
      </div>
      {open && <Library />}
    </Card>
  )
}

function Library(): React.JSX.Element {
  const [status, setStatus] = useState<Status>()
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('toppers')
  const [failed, setFailed] = useState('')
  const id = useId()
  const update = status?.update
  const updating = update?.status === 'running'

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const load = async (): Promise<void> => {
      try {
        const found = await api<Status>('GET', `${base}/status`)
        if (!alive) return
        setStatus(found)
        if (found.update.status === 'running') timer = setTimeout(() => void load(), POLL_MS)
      } catch {
        if (alive) setFailed("Could not open topper's answers. Close this and try again.")
      }
    }
    void load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [updating])

  async function change(path: string, body?: unknown): Promise<void> {
    setFailed('')
    try {
      const next = await api<Status['update']>('POST', `${base}/${path}`, body)
      setStatus((now) => now && { ...now, update: next })
    } catch (e) {
      setFailed(reason(e, 'That did not work. Try again.'))
    }
  }

  if (!status)
    return failed ? <p role="alert">{failed}</p> : <p role="status">Opening the index…</p>
  return (
    <div className="space-y-4">
      <p className="text-sm">
        {count(status.copies)} copies from {count(status.toppers)} topper results. These are test
        series copies that toppers wrote for their institutes, not the answer booklets from the UPSC
        exam.
      </p>
      <div role="tablist" aria-label="Topper's answers" className="flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <Button
            key={key}
            role="tab"
            id={`${id}-${key}`}
            aria-controls={`${id}-panel`}
            aria-selected={tab === key}
            variant={tab === key ? 'primary' : 'secondary'}
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
      </div>
      {failed && <p role="alert">{failed}</p>}
      {update && update.status !== 'idle' && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="status">
            {updating
              ? `${update.step}${update.total ? ` · ${mb(update.received)} of ${mb(update.total)} MB` : ''}`
              : update.message}
          </p>
          {updating && <Button onClick={() => void change('update/cancel')}>Stop</Button>}
        </div>
      )}
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${tab}`}
        key={status.generated}
      >
        {tab === 'toppers' && <Browse status={status} />}
        {tab === 'question' && (
          <ByQuestion
            status={status}
            updating={updating}
            onGet={() => void change('update', { questions: true })}
          />
        )}
        {tab === 'mine' && <MyCopies status={status} />}
      </div>
      <footer className="space-y-1 border-t border-line pt-3 text-xs text-muted">
        <p>
          Index:{' '}
          <a className={link} href="https://topperscopy.hashin.me" target="_blank" rel="noreferrer">
            Topper&apos;s Copy by Hashin
          </a>{' '}
          and the community sources it draws on, including upsckata.com, of {date(status.generated)}
          ,{' '}
          <a
            className={link}
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 4.0
          </a>
          . Rearranged by this app. Ranks are compared with UPSC&apos;s result lists of{' '}
          {Math.min(...status.official_years)} to {Math.max(...status.official_years)}.
        </p>
        <p>
          The PDFs belong to the institutes and toppers who published them. This app holds links
          only: reading a copy here fetches it for that sitting and keeps nothing.
        </p>
        <Button
          variant="ghost"
          className="px-0 text-xs"
          disabled={updating}
          onClick={() => void change('update', { questions: status.question_search })}
        >
          Get the newest index {status.question_search ? '(about 72 MB)' : '(about 2 MB)'}
        </Button>
      </footer>
    </div>
  )
}
