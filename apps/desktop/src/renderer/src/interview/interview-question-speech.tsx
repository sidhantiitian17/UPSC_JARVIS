import { useLocale } from '../i18n/locale-context'
import { INTERVIEW_MEDIA_MESSAGES } from '../i18n/screens/interview-media'
import { screenText } from '../i18n/screens/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'

type Route = {
  base_url: string
  voice: string
  model: string
  revision: string
  response_format: 'mp3' | 'wav'
}
function configured(value: unknown): Route | null {
  if (!value || typeof value !== 'object') return null
  const route = value as Route & { key_set: unknown }
  if (
    route.key_set !== true ||
    typeof route.base_url !== 'string' ||
    !route.base_url ||
    route.base_url.length > 256 ||
    typeof route.voice !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(route.voice) ||
    typeof route.model !== 'string' ||
    !route.model ||
    route.model.length > 128 ||
    typeof route.revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(route.revision) ||
    !['mp3', 'wav'].includes(route.response_format)
  )
    return null
  // The saved route is independently validated by the sidecar. Display only the exact destination.
  const { base_url, voice, model, revision, response_format } = route
  return { base_url, voice, model, revision, response_format }
}

function SpeechForTurn({ text }: { text: string }): React.JSX.Element {
  const { locale } = useLocale()
  const t = (
    key: keyof typeof INTERVIEW_MEDIA_MESSAGES.en,
    vars?: Record<string, string | number>
  ): string => screenText(INTERVIEW_MEDIA_MESSAGES, locale, key, vars)
  const [open, setOpen] = useState(false)
  const [route, setRoute] = useState<Route | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [audio, setAudio] = useState<string | null>(null)
  const generation = useRef(0)
  const media = useRef<HTMLAudioElement | null>(null)
  const objectUrl = useRef<string | null>(null)
  const attachMedia = useCallback((node: HTMLAudioElement | null): void => {
    if (!node && media.current) media.current.pause()
    media.current = node
  }, [])
  const fits =
    !!text.trim() &&
    Array.from(text).length <= 1200 &&
    new TextEncoder().encode(text).length <= 4000

  function release(): void {
    if (media.current) media.current.pause()
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = null
  }
  useEffect(
    () => () => {
      generation.current++
      if (media.current) media.current.pause()
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
      objectUrl.current = null
    },
    []
  )

  async function run<T>(operation: () => Promise<T>, receipt: (value: T) => void): Promise<void> {
    const ticket = ++generation.current
    setBusy(true)
    setError(false)
    setApproved(false)
    try {
      const value = await operation()
      if (generation.current === ticket) receipt(value)
    } catch {
      if (generation.current === ticket) {
        setError(true)
        setRoute(null)
      }
    } finally {
      if (generation.current === ticket) setBusy(false)
    }
  }
  function close(): void {
    generation.current++
    release()
    setAudio(null)
    setBusy(false)
    setError(false)
    setRoute(null)
    setApproved(false)
    setOpen(false)
  }
  function load(): void {
    setOpen(true)
    setRoute(null)
    void run(
      () => api<unknown>('GET', '/speech/setup'),
      (value) => setRoute(configured(value))
    )
  }
  function generate(): void {
    if (!route || !approved || busy || !fits) return
    const expectedType = route.response_format === 'wav' ? 'audio/wav' : 'audio/mpeg'
    release()
    setAudio(null)
    void run(
      () =>
        api<{ content_type: string; base64: string }>('POST', '/speech/synthesize', {
          revision: route.revision,
          text,
          approved: true
        }),
      (out) => {
        if (
          !out ||
          out.content_type !== expectedType ||
          typeof out.base64 !== 'string' ||
          !out.base64 ||
          out.base64.length > 5_592_408
        )
          throw Error('Invalid audio response')
        const bytes = Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0))
        if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw Error('Invalid audio bytes')
        const url = URL.createObjectURL(new Blob([bytes], { type: expectedType }))
        objectUrl.current = url
        setAudio(url)
      }
    )
  }
  return (
    <section
      aria-label={t('speechRegion')}
      className="min-w-0 space-y-2 [overflow-wrap:anywhere] border-t border-line pt-3"
    >
      {!open ? (
        <Button
          className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={load}
          disabled={!fits}
        >
          {t('speechOpen')}
        </Button>
      ) : (
        <>
          <p className="text-xs text-muted">{t('speechIntro')}</p>
          <blockquote className="whitespace-pre-wrap rounded border border-line p-2 text-sm [overflow-wrap:anywhere]">
            {text}
          </blockquote>
          {busy && <p role="status">{t('speechBusy')}</p>}
          {error && <p role="alert">{t('speechError')}</p>}
          {!busy && !route && <p className="text-sm">{t('speechNoRoute')}</p>}
          {route && (
            <>
              <label className="flex gap-2 items-start text-sm [overflow-wrap:anywhere]">
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={busy}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                {t('speechConsent', {
                  url: route.base_url,
                  model: route.model,
                  voice: route.voice,
                  format: route.response_format.toUpperCase()
                })}
              </label>
              <Button
                className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                disabled={!approved || busy || !fits}
                onClick={generate}
              >
                {t('speechGenerate')}
              </Button>
            </>
          )}
          {audio && (
            <audio
              aria-label={t('speechAudio')}
              ref={attachMedia}
              controls
              preload="none"
              src={audio}
              className="w-full max-w-full"
            />
          )}
          <Button className="max-w-full whitespace-normal [overflow-wrap:anywhere]" onClick={close}>
            {t('speechClose')}
          </Button>
          <p className="text-xs text-muted">{t('speechNoAutoplay')}</p>
        </>
      )}
      {!fits && <p className="text-xs text-muted">{t('speechLong')}</p>}
    </section>
  )
}

/** Mount only the active visible question. A changed turn/text or privacy gate destroys local audio and consent. */
export function InterviewQuestionSpeech({
  text,
  turnId
}: {
  text: string
  turnId: string
}): React.JSX.Element {
  const gate = useGate()
  const { locale } = useLocale()
  const t = (
    key: keyof typeof INTERVIEW_MEDIA_MESSAGES.en,
    vars?: Record<string, string | number>
  ): string => screenText(INTERVIEW_MEDIA_MESSAGES, locale, key, vars)
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain)
    return <p className="text-sm text-muted">{t('speechPaused')}</p>
  return <SpeechForTurn key={JSON.stringify([turnId, text, gate.privacyRevision])} text={text} />
}
