import { useLocale } from '../i18n/locale-context'
import { INTERVIEW_MEDIA_MESSAGES } from '../i18n/screens/interview-media'
import { screenText } from '../i18n/screens/types'
import type { SpokenAnswer } from '@jarvis/shared'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useGate } from '../gate/gate-host'

const button = 'rounded-lg border border-line px-3 py-2 hover:bg-surface-2 disabled:opacity-50'

type MicProps = { question: number; onSpeech: (speech?: SpokenAnswer) => void }

export function InterviewMic({ question, onSpeech }: MicProps): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return (
    <VoiceDraft
      key={question + ':' + privacyRevision}
      question={question}
      generation={privacyRevision}
      onSpeech={onSpeech}
    />
  )
}

function VoiceDraft({
  question,
  generation,
  onSpeech
}: MicProps & {
  generation: number
}): React.JSX.Element {
  const { locale } = useLocale()
  const t = (
    key: keyof typeof INTERVIEW_MEDIA_MESSAGES.en,
    vars?: Record<string, string | number>
  ): string => screenText(INTERVIEW_MEDIA_MESSAGES, locale, key, vars)
  const [consent, setConsent] = useState(false)
  const [analyse, setAnalyse] = useState(false)
  const [analysis, setAnalysis] = useState<SpokenAnswer | 'pending' | 'failed'>()
  const [error, setError] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'stopping' | 'review'>(
    'idle'
  )
  const [url, setUrl] = useState('')
  const cleanup = useRef<() => void>(undefined)
  const stop = useRef<() => void>(undefined)

  const discard = useCallback((): void => {
    cleanup.current?.()
    cleanup.current = undefined
    stop.current = undefined
    setAnalyse(false)
    setAnalysis(undefined)
    onSpeech()
    setUrl('')
    setPhase('idle')
    setConsent(false)
  }, [onSpeech])
  useLayoutEffect(() => {
    const blur = (): void => discard()
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('blur', blur)
      cleanup.current?.()
    }
  }, [discard])

  async function record(): Promise<void> {
    const api = window.jarvis?.ext?.['interview-mic']
    setConsent(false)
    setError(false)
    if (
      !consent ||
      !api ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(true)
      return
    }
    const turn = {
      turnId: 'classic:' + question + ':' + crypto.randomUUID(),
      privacyGeneration: generation
    }
    let active = true
    let stream: MediaStream | undefined
    let recorder: MediaRecorder | undefined
    let preview = ''
    const chunks: Blob[] = []
    function release(): void {
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      stream = undefined
    }
    function fail(): void {
      if (!active) return
      discard()
      setError(true)
    }
    let timer = setTimeout(fail, 10000)
    cleanup.current = () => {
      if (!active) return
      active = false
      if (recorder?.state === 'recording') recorder.stop()
      release()
      if (preview) URL.revokeObjectURL(preview)
      void api.cancel(turn).catch(() => {})
    }
    setPhase('starting')
    try {
      const result = await api.start({ ...turn, consent: true })
      if (!active) return
      if (result.kind !== 'started') return fail()
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (!active) {
        release()
        return
      }
      recorder = new MediaRecorder(stream)
      const current = recorder
      current.onerror = fail
      current.ondataavailable = (e) => {
        if (active && e.data.size) chunks.push(e.data)
      }
      current.onstop = () => {
        if (!active) return
        release()
        if (!chunks.length) return fail()
        const clip = new Blob(chunks, { type: current.mimeType })
        preview = URL.createObjectURL(clip)
        setUrl(preview)
        setPhase('review')
        if (!analyse) {
          void api.stop(turn).catch(() => {})
          return
        }
        setAnalysis('pending')
        void pcm16(clip)
          .then(async (pcm) => {
            if (!active) return
            const result = await api.stop(turn, pcm)
            if (!active) return
            setAnalysis(result.kind === 'transcribed' ? result : 'failed')
            if (result.kind === 'transcribed') onSpeech(result)
          })
          .catch(() => {
            if (!active) return
            void api.cancel(turn).catch(() => {})
            setAnalysis('failed')
          })
      }
      stop.current = () => {
        if (!active) return
        setPhase('stopping')
        current.stop()
        release()
      }
      current.start()
      clearTimeout(timer)
      timer = setTimeout(stop.current, 60000)
      setPhase('recording')
    } catch {
      fail()
    }
  }

  return (
    <section
      className="mt-4 min-w-0 space-y-2 [overflow-wrap:anywhere] rounded-lg border border-line p-3 text-sm"
      aria-label={t('micRegion')}
    >
      <p className="font-medium">{t('micHeading')}</p>
      <p className="text-muted">{t('micIntro')}</p>
      {phase === 'idle' && (
        <>
          <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            {t('micConsent')}
          </label>
          <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
            <input
              type="checkbox"
              checked={analyse}
              onChange={(e) => setAnalyse(e.target.checked)}
            />
            {t('micAnalyse')}
          </label>
          <button
            className={button}
            type="button"
            disabled={!consent}
            onClick={() => void record()}
          >
            {t('micRecord')}
          </button>
        </>
      )}
      <div role="status">
        {error
          ? t('micFallback')
          : phase === 'starting'
            ? t('micStarting')
            : phase === 'recording'
              ? t('micRecording')
              : phase === 'stopping'
                ? t('micStopping')
                : ''}
      </div>
      {url && <audio controls aria-label={t('micAudio')} src={url} className="w-full max-w-full" />}
      <div aria-live="polite">
        {analysis === 'pending'
          ? t('micPending')
          : analysis === 'failed'
            ? t('micFailed')
            : analysis && (
                <>
                  <p className="font-medium">{t('micTranscript')}</p>
                  <p>{analysis.text}</p>
                  <p>
                    {t('micMetrics', {
                      wpm: analysis.wpm,
                      pauses: analysis.pauses,
                      fillers: analysis.fillers.length,
                      pitch:
                        analysis.pitchVariationHz === null
                          ? t('micUnavailable')
                          : analysis.pitchVariationHz + ' Hz'
                    })}
                  </p>
                  {!!analysis.fillers.length && (
                    <p>{t('micFillers', { fillers: analysis.fillers.join(', ') })}</p>
                  )}
                </>
              )}
      </div>
      <div className="flex flex-wrap gap-2">
        {phase === 'recording' && (
          <button type="button" className={button} onClick={() => stop.current?.()}>
            {t('micStop')}
          </button>
        )}
        {phase !== 'idle' && (
          <button type="button" className={button} onClick={discard}>
            {url ? t('micDiscard') : t('micCancel')}
          </button>
        )}
      </div>
    </section>
  )
}

async function pcm16(clip: Blob): Promise<ArrayBuffer> {
  const context = new OfflineAudioContext(1, 1, 16000)
  const audio = await context.decodeAudioData(await clip.arrayBuffer())
  const channel = audio.getChannelData(0).subarray(0, 60 * 16000)
  return Int16Array.from(channel, (sample) => Math.max(-32768, Math.min(32767, sample * 32768)))
    .buffer
}
