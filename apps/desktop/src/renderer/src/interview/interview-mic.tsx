import type { SpokenAnswer } from '@jarvis/shared'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useGate } from '../gate/gate-host'
import { canRecord, pcm16, recordClip } from './voice-clip'

const button = 'rounded-lg border border-line px-3 py-2 hover:bg-surface-2 disabled:opacity-50'
const fallback = 'Microphone disabled, denied or unavailable. Continue typing your answer.'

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

  function record(): void {
    const api = window.jarvis?.ext?.['interview-mic']
    setConsent(false)
    setError(false)
    if (!consent || !api || !canRecord()) {
      setError(true)
      return
    }
    const turn = {
      turnId: 'classic:' + question + ':' + crypto.randomUUID(),
      privacyGeneration: generation
    }
    let active = true
    let preview = ''
    setPhase('starting')
    const voice = recordClip(api, turn, {
      recording: () => setPhase('recording'),
      stopping: () => setPhase('stopping'),
      failed: () => {
        discard()
        setError(true)
      },
      clip: (clip) => {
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
    })
    stop.current = voice.stop
    cleanup.current = () => {
      active = false
      voice.cancel()
      if (preview) URL.revokeObjectURL(preview)
    }
  }

  return (
    <section
      className="mt-4 space-y-2 rounded-lg border border-line p-3 text-sm"
      aria-label="Spoken answer"
    >
      <p className="font-medium">Spoken answer · local preview</p>
      <p className="text-muted">
        Requires owner opt-in. Up to 60 seconds. Nothing is uploaded. Changing questions, leaving or
        switching windows clears audio and results.
      </p>
      {phase === 'idle' && (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            Allow microphone for this answer
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={analyse}
              onChange={(e) => setAnalyse(e.target.checked)}
            />
            Analyse locally after recording (requires offline speech model)
          </label>
          <button className={button} type="button" disabled={!consent} onClick={record}>
            Record answer
          </button>
        </>
      )}
      <div role="status">
        {error
          ? fallback
          : phase === 'starting'
            ? 'Requesting microphone…'
            : phase === 'recording'
              ? 'Recording…'
              : phase === 'stopping'
                ? 'Stopping…'
                : ''}
      </div>
      {url && <audio controls aria-label="Recorded answer" src={url} />}
      <div aria-live="polite">
        {analysis === 'pending'
          ? 'Analysing on this device…'
          : analysis === 'failed'
            ? 'No speech detected or local analysis unavailable. Check the offline model.'
            : analysis && (
                <>
                  <p className="font-medium">Local transcript · estimate</p>
                  <p>{analysis.text}</p>
                  <p>
                    {analysis.wpm} wpm · {analysis.pauses} pauses (≥0.5 s) ·{' '}
                    {analysis.fillers.length} fillers · Pitch variation:{' '}
                    {analysis.pitchVariationHz === null
                      ? 'unavailable'
                      : analysis.pitchVariationHz + ' Hz'}
                  </p>
                  {!!analysis.fillers.length && (
                    <p>Possible fillers: {analysis.fillers.join(', ')}</p>
                  )}
                </>
              )}
      </div>
      <div className="flex gap-2">
        {phase === 'recording' && (
          <button type="button" className={button} onClick={() => stop.current?.()}>
            Stop recording
          </button>
        )}
        {phase !== 'idle' && (
          <button type="button" className={button} onClick={discard}>
            {url ? 'Discard recording' : 'Cancel recording'}
          </button>
        )}
      </div>
    </section>
  )
}
