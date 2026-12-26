import { DOUBT_LANGUAGES, type DoubtLanguage } from '@jarvis/shared/src/ipc-ext/doubt-mic'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { canRecord, pcm16, recordClip } from '../interview/voice-clip'

const LANGUAGE_NAMES: Record<DoubtLanguage, string> = {
  auto: 'Not sure, let it listen',
  hi: 'Hindi or Hinglish',
  en: 'English'
}
const PHASES = {
  starting: 'Opening the microphone…',
  recording: 'Recording, up to 60 seconds…',
  writing: 'Writing it down on this computer. This can take up to a minute.'
}

/** Speaks a doubt into text on this computer. The recording is thrown away; the words go to `onText`. */
export function DoubtVoice({
  generation,
  onText
}: {
  generation: number
  onText: (text: string) => void
}): React.JSX.Element | null {
  const [ready, setReady] = useState<boolean>()
  const [consent, setConsent] = useState(false)
  const [language, setLanguage] = useState<DoubtLanguage>('auto')
  const [phase, setPhase] = useState<'idle' | keyof typeof PHASES>('idle')
  const [note, setNote] = useState('')
  const stop = useRef<() => void>(undefined)
  const cancel = useRef<() => void>(undefined)

  useEffect(() => {
    let alive = true
    const check = window.jarvis?.ext?.['doubt-mic']?.available()
    void Promise.resolve(check ?? false)
      .catch(() => false)
      .then((yes) => {
        if (alive) setReady(yes && canRecord())
      })
    const blur = (): void => {
      if (!cancel.current) return
      end('The window lost focus, so the recording was thrown away.')
    }
    window.addEventListener('blur', blur)
    return () => {
      alive = false
      window.removeEventListener('blur', blur)
      cancel.current?.()
    }
  }, [])

  function end(message = ''): void {
    cancel.current?.()
    cancel.current = undefined
    setPhase('idle')
    setNote(message)
  }

  function record(): void {
    const mic = window.jarvis?.ext?.['doubt-mic']
    setConsent(false)
    if (!mic || !consent) return
    setNote('')
    setPhase('starting')
    const turn = { turnId: 'doubt:' + crypto.randomUUID(), privacyGeneration: generation }
    let active = true
    const failed = (): void => {
      if (active) end('The microphone or the speech model did not work. You can still type.')
    }
    const voice = recordClip(mic, turn, {
      recording: () => setPhase('recording'),
      stopping: () => setPhase('writing'),
      failed,
      clip: (clip) =>
        void pcm16(clip)
          .then((pcm) => mic.stop(turn, pcm, language))
          .then((result) => {
            if (!active) return
            if (result.kind !== 'transcribed') return failed()
            end()
            onText(result.text)
          })
          .catch(failed)
    })
    stop.current = voice.stop
    cancel.current = () => {
      active = false
      voice.cancel()
    }
  }

  if (ready === undefined) return null
  if (!ready)
    return (
      <p className="text-sm text-muted">
        Speaking is not set up on this computer: it needs the offline speech model. Typing works
        just as well.
      </p>
    )
  return (
    <section aria-label="Speak your doubt" className="flex flex-col gap-2 text-sm">
      {phase === 'idle' ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              Allow the microphone for this doubt
            </label>
            <label className="flex items-center gap-2">
              I will speak
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as DoubtLanguage)}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              >
                {DOUBT_LANGUAGES.map((id) => (
                  <option key={id} value={id}>
                    {LANGUAGE_NAMES[id]}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={!consent} onClick={record}>
              Record my doubt
            </Button>
          </div>
          <p className="text-muted">
            Up to 60 seconds. It is written down on this computer and the recording is not kept.
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {phase === 'recording' && (
            <Button onClick={() => stop.current?.()}>Stop and write it down</Button>
          )}
          <Button variant="ghost" onClick={() => end()}>
            Cancel recording
          </Button>
        </div>
      )}
      <p role="status">{phase === 'idle' ? note : PHASES[phase]}</p>
    </section>
  )
}
