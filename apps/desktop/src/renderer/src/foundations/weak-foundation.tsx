import { useLocale } from '../i18n/locale-context'
import { useFoundationsCopy, type FoundationsCopy } from '../i18n/screens/foundations'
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

function counts(item: Earlier, text: FoundationsCopy, short = false): string {
  if (!short && !item.last_answer) return text('noAnswers')
  const vars = {
    right: item.right,
    total: item.total,
    last: item.last_answer ? new Date(item.last_answer).toLocaleDateString() : '',
    title: item.counted_in?.title ?? ''
  }
  return text(
    short
      ? item.counted_in
        ? 'countShortWide'
        : 'countShort'
      : item.counted_in
        ? 'countRecentWide'
        : 'countRecent',
    vars
  )
}

function summary(view: View, text: FoundationsCopy, locale: string): string {
  if (locale === 'en') return view.summary
  if (view.status === 'no_topic') return text('noTopic')
  if (view.status === 'no_links') return text('noLinks')
  const top = view.earlier?.[0]
  if (!top) return view.summary
  if (top.verdict === 'shaky')
    return text('shakySummary', { title: top.title, counts: counts(top, text, true) })
  if (top.verdict === 'untested') return text('untestedSummary', { title: top.title })
  return text('steadySummary')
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
  const { locale } = useLocale()
  const text = useFoundationsCopy()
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
        {state === 'loading' ? text('checking') : text('checkFailed')}
      </p>
    )
  const earlier = view.earlier ?? []
  if (view.status === 'no_topic' || view.status === 'no_links')
    return (
      <p className="text-sm text-muted">
        {[summary(view, text, locale), view.note].join(' ').trim()}
      </p>
    )
  return (
    <section
      aria-label={text('earlierTopics')}
      className="flex flex-col gap-3 rounded-lg border border-line p-3 text-sm"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={details}
        className="min-h-10 text-left font-semibold wrap-anywhere"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden>{open ? '▾' : '▸'}</span> {summary(view, text, locale)}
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
                      {text('readFirst', {
                        topic: topic.title,
                        book: passage.title,
                        page: passage.page,
                        paragraph: passage.paragraph
                      })}
                      <TextOrigin chunk={passage} />
                    </p>
                    {passage.excerpt && (
                      <blockquote className="border-l-2 border-line pl-3 text-muted wrap-anywhere">
                        {passage.excerpt}
                      </blockquote>
                    )}
                    <Button
                      aria-label={text('openPageAria', { page: passage.page, book: passage.title })}
                      onClick={() =>
                        (onOpenPage ?? requestReader)({
                          documentId: passage.document_id,
                          page: passage.page
                        })
                      }
                    >
                      {text('openPage', { page: passage.page })}
                    </Button>
                  </>
                ) : (
                  <p className="text-muted">{text('noPassage', { topic: topic.title })}</p>
                )}
              </div>
            ))}
            {source === 'review' && view.read_first?.some((r) => r.passage) && (
              <p className="text-muted">{text('reviewLeave')}</p>
            )}
            <ul aria-label={text('checkTopics')} className="flex flex-col gap-3">
              {earlier.map((t) => (
                <li key={t.id} className="flex flex-col gap-1 border-t border-line pt-3">
                  <p className="font-semibold">{t.title}</p>
                  <p>
                    {text(t.verdict)}. {counts(t, text)}.
                  </p>
                  <p className="text-muted">
                    {text('needed', { title: t.needed_by.title })}
                    {t.why ? `: ${t.why}` : '.'}
                  </p>
                  {t.state === 'suggested' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted">{text('suggested')}</span>
                      <Button
                        disabled={busy}
                        aria-label={text('confirmAria', { title: t.title })}
                        onClick={() => void decide(t, 'confirm')}
                      >
                        {text('confirm')}
                      </Button>
                      <Button
                        disabled={busy}
                        aria-label={text('rejectAria', { title: t.title })}
                        onClick={() => void decide(t, 'reject')}
                      >
                        {text('reject')}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted">
                      {t.state === 'own' ? text('ownLink') : text('confirmedLink')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {error && (
              <p role="alert" className="text-danger">
                {error ===
                'That did not work. Check that the local service is running, then try again.'
                  ? text('linkFailed')
                  : error}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
