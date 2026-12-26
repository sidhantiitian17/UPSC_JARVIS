import { useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useCaRevisionText } from '../i18n/screens/ca-revision'
import { useGate } from '../gate/gate-host'

type Ref = { source_id: string; url: string }
type Prompt = {
  status: 'ready' | 'pending'
  requested: number
  count: number
  selected_headlines: number
  distinct_passages: number
  receipt: string | null
  questions: { stem: string; options: string[] }[]
}
type Answer = {
  answer: string
  correct: boolean
  excerpt: string
  document_id: number
  document_title: string
  document_sha256: string
  page: number
  char_start: number
  char_end: number
  chunk_id: number
}
type Result = { status: 'checked' | 'pending'; items: Answer[] }

type Props = { day: string; headlines: Ref[] }

export function MixedRevisionPanel(props: Props): React.JSX.Element {
  const t = useCaRevisionText()
  const { privacyRevision = 0, privacyPending = false, privacyUncertain = false } = useGate()
  if (privacyPending || privacyUncertain) {
    return (
      <section aria-label={t('mixedRegion')}>
        <Button type="button" disabled>
          {t('mixedBuild')}
        </Button>
        <p role="status">{t('mixedPrivate')}</p>
      </section>
    )
  }
  // Pending/uncertain state unmounts all private data. A revision change
  // replaces the exercise even if no pending frame was observed.
  return <ActiveMixedRevisionPanel key={privacyRevision} {...props} />
}

function ActiveMixedRevisionPanel({ day, headlines }: Props): React.JSX.Element {
  const t = useCaRevisionText()
  const { requestReader } = useGate()
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [choices, setChoices] = useState<Record<number, number>>({})
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  const mounted = useRef(false)
  // Invalidate before paint at unmount, including detached event callbacks
  // and in-flight results; no render-phase ref writes or effect state resets.
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      seq.current += 1
    }
  }, [])
  const body = { day, headlines, confirmed: true }
  const path = '/current-affairs/revision/mixed'
  async function run(work: (id: number) => Promise<void>): Promise<void> {
    if (!mounted.current) return
    const id = ++seq.current
    setBusy(true)
    setError(false)
    try {
      await work(id)
    } catch {
      if (id === seq.current && mounted.current) setError(true)
    } finally {
      if (id === seq.current && mounted.current) setBusy(false)
    }
  }
  function start(): void {
    if (!mounted.current) return
    setPrompt(null)
    setResult(null)
    setChoices({})
    void run(async (id) => {
      const incoming = await api<Prompt>('POST', path, body)
      if (id !== seq.current || !mounted.current) return
      if (
        !['ready', 'pending'].includes(incoming.status) ||
        incoming.requested !== 10 ||
        !Number.isSafeInteger(incoming.count) ||
        incoming.count < 0 ||
        incoming.count > 10 ||
        !Array.isArray(incoming.questions) ||
        incoming.questions.length !== incoming.count ||
        incoming.questions.some(
          (q) => typeof q.stem !== 'string' || !Array.isArray(q.options) || q.options.length !== 4
        ) ||
        (incoming.status === 'ready' &&
          (!incoming.receipt ||
            !/^[0-9a-f]{64}$/.test(incoming.receipt) ||
            incoming.count === 0)) ||
        (incoming.status === 'pending' && (incoming.count !== 0 || incoming.receipt !== null))
      )
        throw new Error('Invalid local mixed quiz')
      setPrompt(incoming)
    })
  }
  function check(): void {
    if (
      !mounted.current ||
      !prompt?.receipt ||
      !prompt.questions.every((_, i) => choices[i] !== undefined)
    )
      return
    const exact = {
      ...body,
      receipt: prompt.receipt,
      choices: prompt.questions.map((_, i) => choices[i])
    }
    void run(async (id) => {
      const checked = await api<Result>('POST', path + '/check', exact)
      if (id !== seq.current || !mounted.current) return
      if (
        !['checked', 'pending'].includes(checked.status) ||
        !Array.isArray(checked.items) ||
        (checked.status === 'checked' && checked.items.length !== prompt.count) ||
        (checked.status === 'pending' && checked.items.length !== 0)
      )
        throw new Error('Invalid local mixed answers')
      setResult(checked)
    })
  }
  return (
    <section aria-label={t('mixedRegion')} className="mt-3 rounded-card border border-line p-3">
      <h3 className="font-semibold">{t('mixedTitle', { count: headlines.length })}</h3>
      <p className="text-xs text-muted">{t('mixedHelp')}</p>
      <Button type="button" disabled={busy} onClick={start}>
        {t('mixedBuild')}
      </Button>
      {error && <p role="alert">{t('mixedError')}</p>}
      {prompt?.status === 'pending' && <p role="status">{t('mixedPending')}</p>}
      {prompt?.status === 'ready' && (
        <>
          <p role="status">
            {t('mixedCount', { count: prompt.count, passages: prompt.distinct_passages })}{' '}
            {prompt.count < 10 ? t('shortage') : ''}
          </p>
          {prompt.questions.map((q, i) => (
            <fieldset
              disabled={busy || !!result}
              key={q.stem}
              className="mt-2 rounded border border-line p-2"
            >
              <legend>{q.stem}</legend>
              {q.options.map((option, index) => (
                <label className="block" key={option}>
                  <input
                    type="radio"
                    name={`mixed-${prompt.receipt}-${i}`}
                    checked={choices[i] === index}
                    onChange={() => {
                      if (mounted.current) setChoices((previous) => ({ ...previous, [i]: index }))
                    }}
                  />
                  {option}
                </label>
              ))}
            </fieldset>
          ))}
          {!result && (
            <Button
              type="button"
              disabled={busy || !prompt.questions.every((_, i) => choices[i] !== undefined)}
              onClick={check}
            >
              {t('mixedCheck')}
            </Button>
          )}
        </>
      )}
      {result?.status === 'pending' && <p role="status">{t('changed')}</p>}
      {result?.status === 'checked' && (
        <ol aria-label={t('mixedAnswers')}>
          {result.items.map((item) => (
            <li
              key={`${item.document_id}:${item.page}:${item.char_start}`}
              className="mt-2 rounded border border-line p-2"
            >
              <p>{t(item.correct ? 'mixedMatches' : 'sourceAnswer', { answer: item.answer })}</p>
              <blockquote className="whitespace-pre-wrap break-words">{item.excerpt}</blockquote>
              <p className="text-xs text-muted">
                {t('mixedEdition', {
                  title: item.document_title,
                  page: item.page,
                  digest: item.document_sha256.slice(0, 12)
                })}
              </p>
              <Button
                type="button"
                onClick={() => {
                  if (mounted.current)
                    requestReader({ documentId: item.document_id, page: item.page })
                }}
              >
                {t('mixedOpen', { page: item.page })}
              </Button>
              <p className="text-xs text-muted">{t('ordinaryOnly')}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
