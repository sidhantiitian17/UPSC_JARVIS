import { useLocale } from '../i18n/locale-context'
import {
  MAINS_SOCIOLOGY_MESSAGES,
  type MainsSociologyMessageKey
} from '../i18n/screens/mains-sociology'
import { screenText } from '../i18n/screens/types'
import { useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import type { SociologyPaper } from './sociology-scaffold-guide'

type Role = 'theory' | 'counterpoint' | 'indian-context'
type Node = {
  node_id: string
  title: string
  paper: SociologyPaper
  kind: string
  reviewed: boolean
}
type Evidence = Node & {
  role: Role
  source: {
    quote: string
    page: number
    document_id: number
    chunk_id: number
    book_sha256: string
    source_digest: string
    node_revision: string
    mapping_revision: string
  }
}
type Preview = { paper: SociologyPaper; receipt: string; sources: Evidence[] }
const PATH = '/mains/sociology/grounded'
const ROLES: { role: Role; label: MainsSociologyMessageKey }[] = [
  { role: 'theory', label: 'roleTheory' },
  { role: 'counterpoint', label: 'roleCounter' },
  { role: 'indian-context', label: 'roleContext' }
]

type Props = {
  paper: SociologyPaper
  draft: string
  disabled: boolean
  remaining: number
  onAppend: (note: string, expectedDraft: string) => void
}
type Pick = { role: Role; node_id: string }

export function SociologyGroundedPanel(props: Props): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsSociologyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_SOCIOLOGY_MESSAGES, locale, key, vars)
  const { privacyRevision = 0, privacyPending = false, privacyUncertain = false } = useGate()
  if (privacyPending || privacyUncertain || props.disabled) {
    return (
      <section aria-label={m('groundedRegion')} className="rounded-card border border-line p-3">
        <h3 className="font-semibold">{m('groundedHeading')}</h3>
        <Button disabled>{m('loadMapped')}</Button>
        <p role="status">
          {privacyPending || privacyUncertain ? m('privacyUnavailable') : m('editorUnavailable')}
        </p>
      </section>
    )
  }
  return (
    <ActiveSociologyGroundedPanel key={JSON.stringify([privacyRevision, props.paper])} {...props} />
  )
}

function ActiveSociologyGroundedPanel({
  paper,
  draft,
  remaining,
  onAppend
}: Props): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsSociologyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_SOCIOLOGY_MESSAGES, locale, key, vars)
  const [catalogue, setCatalogue] = useState<Node[] | null>(null)
  const [selection, setSelection] = useState<Record<Role, string>>({
    theory: '',
    counterpoint: '',
    'indian-context': ''
  })
  const [review, setReview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<MainsSociologyMessageKey | ''>('')
  const seq = useRef(0)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      seq.current += 1
    }
  }, [])
  const picks = ROLES.filter(({ role }) => selection[role]).map(({ role }) => ({
    role,
    node_id: selection[role]
  }))
  const eligible =
    !!selection.theory &&
    !!selection['indian-context'] &&
    new Set(picks.map((p) => p.node_id)).size === picks.length
  async function run(work: (id: number) => Promise<void>): Promise<void> {
    if (!mounted.current || busy) return
    const id = ++seq.current
    setBusy(true)
    setMessage('')
    try {
      await work(id)
    } catch {
      if (id === seq.current && mounted.current) {
        setReview(null)
        setMessage('mappingChanged')
      }
    } finally {
      if (id === seq.current && mounted.current) setBusy(false)
    }
  }
  function load(): void {
    if (!mounted.current || busy) return
    setCatalogue(null)
    setReview(null)
    void run(async (id) => {
      const result = await api<{ nodes: Node[] }>('GET', PATH + '/catalogue')
      if (id !== seq.current || !mounted.current) return
      if (!Array.isArray(result.nodes) || result.nodes.length > 400)
        throw new Error('Invalid roster')
      setCatalogue(result.nodes)
    })
  }
  function preview(): void {
    if (!mounted.current || busy || !eligible || !catalogue) return
    setReview(null)
    void run(async (id) => {
      const result = await api<Preview>('POST', PATH + '/preview', {
        paper,
        nodes: picks,
        confirmed: true
      })
      if (id !== seq.current || !mounted.current) return
      if (
        result.paper !== paper ||
        !/^[0-9a-f]{64}$/.test(result.receipt) ||
        !Array.isArray(result.sources) ||
        result.sources.length !== picks.length ||
        result.sources.some(
          (e, i) =>
            e.node_id !== picks[i].node_id ||
            e.role !== picks[i].role ||
            e.paper !== (e.role === 'indian-context' ? 'II' : paper) ||
            typeof e.source?.quote !== 'string' ||
            e.source.quote.length > 900 ||
            !/^[0-9a-f]{64}$/.test(e.source.book_sha256)
        )
      )
        throw new Error('Invalid source receipt')
      setReview(result)
    })
  }
  return (
    <section aria-label={m('groundedRegion')} className="rounded-card border border-line p-3">
      <h3 className="font-semibold">{m('groundedHeading')}</h3>
      <p className="text-xs text-muted">{m('sourceInstructions', { paper })}</p>
      <Button disabled={busy} onClick={load}>
        {m('loadMapped')}
      </Button>
      {catalogue && (
        <>
          {ROLES.map(({ role, label }) => (
            <label key={role} className="mt-2 block text-sm">
              {m(label)}
              <select
                aria-label={m(label)}
                className="block w-full rounded border border-line bg-app-bg p-2"
                disabled={busy}
                value={selection[role]}
                onChange={(e) => {
                  if (!mounted.current || busy) return
                  const value = e.currentTarget.value
                  setSelection((previous) => ({ ...previous, [role]: value }))
                  setReview(null)
                  setMessage('')
                }}
              >
                <option value="">{m('chooseMapped')}</option>
                {catalogue
                  .filter((n) => n.paper === (role === 'indian-context' ? 'II' : paper))
                  .map((n) => (
                    <option key={n.node_id} value={n.node_id}>
                      {n.title} · {n.reviewed ? m('ownerReviewed') : m('notReviewedRoster')} ·{' '}
                      {n.kind}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <Button disabled={busy || !eligible} onClick={preview}>
            {m('verify')}
          </Button>
          {review && (
            <>
              <div className="grid gap-2 md:grid-cols-3">
                {review.sources.map((e) => (
                  <article key={e.role} className="rounded border border-line p-2">
                    <h4 className="font-medium">
                      {m(ROLES.find((r) => r.role === e.role)!.label)}
                    </h4>
                    <p>{e.title}</p>
                    <p className="text-xs text-muted">
                      {m('sourceMeta', {
                        paper: e.paper,
                        review: m(e.reviewed ? 'reviewedByOwner' : 'notReviewedSyllabus'),
                        doc: e.source.document_id,
                        page: e.source.page,
                        edition: e.source.book_sha256.slice(0, 12)
                      })}
                    </p>
                    <blockquote className="whitespace-pre-wrap break-words text-sm">
                      {e.source.quote}
                    </blockquote>
                  </article>
                ))}
              </div>
              <AppendOwnNote
                key={JSON.stringify([draft, remaining, review.receipt])}
                paper={paper}
                draft={draft}
                remaining={remaining}
                picks={picks}
                receipt={review.receipt}
                onInvalid={() => {
                  if (!mounted.current) return
                  setReview(null)
                  setMessage('mappingChanged')
                }}
                onAppend={(chosen, expectedDraft) => {
                  if (!mounted.current) return
                  onAppend(chosen, expectedDraft)
                  setMessage('appended')
                }}
              />
            </>
          )}
        </>
      )}
      {busy && <p role="status">{m('checking')}</p>}
      {message && <p role="status">{m(message)}</p>}
    </section>
  )
}

function AppendOwnNote({
  paper,
  draft,
  remaining,
  picks,
  receipt,
  onAppend,
  onInvalid
}: {
  paper: SociologyPaper
  draft: string
  remaining: number
  picks: Pick[]
  receipt: string
  onAppend: Props['onAppend']
  onInvalid: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsSociologyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_SOCIOLOGY_MESSAGES, locale, key, vars)
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)
  const inFlight = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function append(): Promise<void> {
    if (
      !mounted.current ||
      inFlight.current ||
      !confirmed ||
      !note.trim() ||
      note.length > Math.max(0, remaining)
    )
      return
    inFlight.current = true
    const chosen = note
    setBusy(true)
    try {
      const result = await api<{ status: string; append_text: string }>(
        'POST',
        PATH + '/append-check',
        { paper, nodes: picks, confirmed: true, receipt, note: chosen }
      )
      if (!mounted.current) return
      if (result.status !== 'owner-note-only' || result.append_text !== chosen)
        throw new Error('Invalid append receipt')
      onAppend(chosen, draft)
      setConfirmed(false)
      setNote('')
    } catch {
      if (mounted.current) {
        setConfirmed(false)
        onInvalid()
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <>
      <label className="block text-sm">
        {m('ownNote')}
        <textarea
          aria-label={m('ownNote')}
          rows={3}
          maxLength={600}
          className="block w-full rounded border border-line bg-app-bg p-2"
          value={note}
          disabled={busy}
          onChange={(e) => {
            if (!mounted.current || inFlight.current) return
            setNote(e.currentTarget.value)
            setConfirmed(false)
          }}
        />
      </label>
      <label className="block text-sm">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy || !note.trim()}
          onChange={(e) => {
            if (mounted.current && !inFlight.current) setConfirmed(e.currentTarget.checked)
          }}
        />{' '}
        {m('ownConsent')}
      </label>
      <Button
        disabled={busy || !confirmed || !note.trim() || note.length > remaining}
        onClick={() => void append()}
      >
        {m('appendOwn')}
      </Button>
      {busy && <p role="status">{m('checking')}</p>}
    </>
  )
}
