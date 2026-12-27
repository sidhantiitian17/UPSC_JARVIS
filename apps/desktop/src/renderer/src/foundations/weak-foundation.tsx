import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { TextOrigin } from '../reader/text-origin'
import { decideLink, problem } from './link-api'

type Schemas = components['schemas']
type View = Schemas['FoundationView']
type Earlier = Schemas['EarlierTopic']
type OpenPage = (page: { documentId: number; page: number }) => void
type Props = { source: 'pyq' | 'gate' | 'review'; id: string | number; onOpenPage?: OpenPage }

const VERDICT: Record<Earlier['verdict'], string> = {
  shaky: 'Probably shaky',
  untested: 'Not enough answers to say',
  steady: 'Looks steady'
}

function counts(t: Earlier): string {
  if (!t.last_answer) return 'No answers in the last 90 days'
  const where = t.counted_in ? `, counted over the wider topic “${t.counted_in.title}”` : ''
  const last = new Date(t.last_answer).toLocaleDateString()
  return `${t.right} of ${t.total} right in the last 90 days${where}. Last answer: ${last}`
}

/**
 * Behind a wrong answer: the earlier topic that is probably shaky. Mount it only after the wrong answer is
 * shown; it asks the service at once. A screen that covers the app passes its own `onOpenPage`.
 */
export function WeakFoundation(props: Props): React.JSX.Element | null {
  const { privacyRevision } = useGate()
  return <Result key={`${props.source}:${props.id}:${privacyRevision}`} {...props} />
}

function Result({ source, id, onOpenPage }: Props): React.JSX.Element | null {
  const { requestReader } = useGate()
  const details = useId()
  const [view, setView] = useState<View | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'nothing' | 'failed'>('loading')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)

  const load = useCallback(async (): Promise<void> => {
    try {
      const found = await api<View>('GET', `/foundations/${source}/${encodeURIComponent(id)}`)
      if (!found?.summary) throw new Error('no result')
      if (!alive.current) return
      setView(found)
      setState('ready')
    } catch (e) {
      // 409: there is no wrong answer to explain, so there is nothing to say.
      if (alive.current) setState(e instanceof ApiError && e.status === 409 ? 'nothing' : 'failed')
    }
  }, [source, id])
  useEffect(() => {
    alive.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the request answers
    void load()
    return () => {
      alive.current = false
    }
  }, [load])

  const decide = async (t: Earlier, decision: 'confirm' | 'reject'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await decideLink(t.needed_by.id, t.id, decision)
      await load()
    } catch (e) {
      if (alive.current) setError(problem(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  if (state === 'nothing') return null
  if (state !== 'ready' || !view)
    return (
      <p className="text-sm text-muted">
        {state === 'loading'
          ? 'Checking the earlier topics…'
          : 'Could not check the earlier topics.'}
      </p>
    )
  const earlier = view.earlier ?? []
  if (view.status === 'no_topic' || view.status === 'no_links')
    return <p className="text-sm text-muted">{[view.summary, view.note].join(' ').trim()}</p>
  return (
    <section
      aria-label="Earlier topics"
      className="flex flex-col gap-3 rounded-lg border border-line p-3 text-sm"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={details}
        className="min-h-10 text-left font-semibold wrap-anywhere"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden>{open ? '▾' : '▸'}</span> {view.summary}
      </button>
      <div id={details} hidden={!open} className="flex flex-col gap-3 [&[hidden]]:hidden">
        {open && (
          <>
            {view.note && <p className="text-muted">{view.note}</p>}
            {(view.read_first ?? []).map(({ topic, passage }) => (
              <div key={topic.id} className="flex flex-col items-start gap-1">
                {passage ? (
                  <>
                    <p>
                      Read first for “{topic.title}”: {passage.title}, page {passage.page},
                      paragraph {passage.paragraph}
                      <TextOrigin chunk={passage} />
                    </p>
                    {passage.excerpt && (
                      <blockquote className="border-l-2 border-line pl-3 text-muted wrap-anywhere">
                        {passage.excerpt}
                      </blockquote>
                    )}
                    <Button
                      aria-label={`Open page ${passage.page} of ${passage.title}`}
                      onClick={() =>
                        (onOpenPage ?? requestReader)({
                          documentId: passage.document_id,
                          page: passage.page
                        })
                      }
                    >
                      Open page {passage.page}
                    </Button>
                  </>
                ) : (
                  <p className="text-muted">
                    No matching passage was found in your books for “{topic.title}”.
                  </p>
                )}
              </div>
            ))}
            {source === 'review' && view.read_first?.some((r) => r.passage) && (
              <p className="text-muted">
                Opening a page leaves this review. This answer stays saved for 10 minutes; after
                that the card is asked again.
              </p>
            )}
            <ul aria-label="Earlier topics to check" className="flex flex-col gap-3">
              {earlier.map((t) => (
                <li key={t.id} className="flex flex-col gap-1 border-t border-line pt-3">
                  <p className="font-semibold">{t.title}</p>
                  <p>
                    {VERDICT[t.verdict]}. {counts(t)}.
                  </p>
                  <p className="text-muted">
                    Needed for “{t.needed_by.title}”{t.why ? `: ${t.why}` : '.'}
                  </p>
                  {t.state === 'suggested' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted">Suggested link, not confirmed by you.</span>
                      <Button
                        disabled={busy}
                        aria-label={`Confirm link: ${t.title}`}
                        onClick={() => void decide(t, 'confirm')}
                      >
                        Confirm
                      </Button>
                      <Button
                        disabled={busy}
                        aria-label={`Not related: ${t.title}`}
                        onClick={() => void decide(t, 'reject')}
                      >
                        Not related
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted">
                      {t.state === 'own' ? 'You added this link.' : 'You confirmed this link.'}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
