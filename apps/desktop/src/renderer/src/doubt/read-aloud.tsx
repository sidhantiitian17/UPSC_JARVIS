import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'

const speech = (): SpeechSynthesis | undefined => window.speechSynthesis

/** Hindi, then Indian English, then any English. Never a voice that sends the text away. */
function ownVoice(): SpeechSynthesisVoice | undefined {
  const own = (speech()?.getVoices() ?? []).filter((voice) => voice.localService === true)
  const starts = (tag: string): SpeechSynthesisVoice | undefined =>
    own.find((voice) => voice.lang.replace('_', '-').toLowerCase().startsWith(tag))
  return starts('hi-in') ?? starts('en-in') ?? starts('en')
}

/** Reads the text with a voice of this computer. Give it a `key`, so that new text stops the old one. */
export function ReadAloud({ text }: { text: string }): React.JSX.Element {
  const [voice, setVoice] = useState(ownVoice)
  const [reading, setReading] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    // Windows lists its voices a moment after the first question for them.
    const update = (): void => setVoice(ownVoice())
    speech()?.addEventListener('voiceschanged', update)
    return () => {
      speech()?.removeEventListener('voiceschanged', update)
      if (started.current) speech()?.cancel()
    }
  }, [])

  function read(): void {
    const synth = speech()
    if (!synth || !voice) return
    synth.cancel()
    started.current = true
    setReading(true)
    const parts = text.replaceAll('____', 'blank').split(/(?<=[.?!।])\s+/)
    parts.forEach((part, i) => {
      const said = new SpeechSynthesisUtterance(part)
      said.voice = voice
      said.lang = voice.lang
      if (i === parts.length - 1) said.onend = () => setReading(false)
      said.onerror = () => setReading(false)
      synth.speak(said)
    })
  }

  if (!voice)
    return (
      <p className="text-sm text-muted">
        Reading aloud is not available: this computer has no Hindi or English voice of its own.
      </p>
    )
  return (
    <div>
      {reading ? (
        <Button
          onClick={() => {
            speech()?.cancel()
            setReading(false)
          }}
        >
          Stop reading
        </Button>
      ) : (
        <Button onClick={read}>Read aloud</Button>
      )}
    </div>
  )
}
