import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

type Setup = {
  base_url: string
  model: string
  voice: string
  response_format?: 'mp3' | 'wav'
  revision: string
  secret_name: string
  key_set: boolean
}

export function CoachSpeech({ text }: { text: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [voice, setVoice] = useState('')
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [key, setKey] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [audio, setAudio] = useState<string | null>(null)
  const matches =
    setup?.base_url === url &&
    setup?.model === model &&
    setup?.voice === voice &&
    (setup?.response_format ?? 'mp3') === format
  const textFits = text.length <= 1200 && new TextEncoder().encode(text).length <= 4000
  const alive = useRef(true)
  const objectUrl = useRef<string | null>(null)
  const replaceAudio = (next: string | null): void => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = next
    setAudio(next)
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
      objectUrl.current = null
    }
  }, [])

  const load = async (): Promise<void> => {
    const current = await api<Setup | null>('GET', '/speech/setup')
    setSetup(current)
    setUrl(current?.base_url ?? '')
    setModel(current?.model ?? '')
    setVoice(current?.voice ?? '')
    setFormat(current?.response_format ?? 'mp3')
    setConsent(false)
  }
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(false)
    setConsent(false)
    try {
      await work()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const update = (set: (value: string) => void, value: string): void => {
    set(value)
    setConsent(false)
    replaceAudio(null)
  }
  return (
    <div className="flex flex-col items-start gap-2 border-t border-line pt-3">
      <Button
        disabled={busy}
        onClick={() => {
          setOpen(!open)
          setConsent(false)
          replaceAudio(null)
          setKey('')
          if (!open) void run(load)
        }}
      >
        {open ? 'Close speech' : 'Read this reply with speech'}
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">
            Set a separate FreeLLMAPI-compatible speech router and key. Generating speech uses your
            provider credits. It does not play until you press play.
          </p>
          <label className="flex flex-col gap-1 text-sm">
            Speech base URL
            <input
              className="rounded border border-line bg-surface-2 p-2"
              maxLength={256}
              value={url}
              disabled={busy || !!setup?.key_set}
              onChange={(e) => update(setUrl, e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Speech model
            <input
              className="rounded border border-line bg-surface-2 p-2"
              maxLength={128}
              value={model}
              disabled={busy || !!setup?.key_set}
              onChange={(e) => update(setModel, e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Speech voice
            <input
              className="rounded border border-line bg-surface-2 p-2"
              maxLength={64}
              value={voice}
              disabled={busy || !!setup?.key_set}
              onChange={(e) => update(setVoice, e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Speech output format
            <select
              className="rounded border border-line bg-surface-2 p-2"
              value={format}
              disabled={busy || !!setup?.key_set}
              onChange={(e) => {
                setFormat(e.target.value === 'wav' ? 'wav' : 'mp3')
                setConsent(false)
                replaceAudio(null)
              }}
            >
              <option value="mp3">MP3</option>
              <option value="wav">WAV (PCM16)</option>
            </select>
          </label>
          <Button
            disabled={busy || !!setup?.key_set || !url.trim() || !model.trim() || !voice.trim()}
            onClick={() =>
              void run(async () => {
                await api<Setup>('PUT', '/speech/setup', {
                  base_url: url.trim(),
                  model: model.trim(),
                  voice: voice.trim(),
                  response_format: format
                })
                await load()
              })
            }
          >
            Save speech route
          </Button>
          {setup && matches && (
            <>
              {setup.key_set ? (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await window.jarvis.secrets.delete(setup.secret_name)
                      replaceAudio(null)
                      await load()
                    })
                  }
                >
                  Remove speech key
                </Button>
              ) : (
                <>
                  <label className="flex flex-col gap-1 text-sm">
                    Speech API key
                    <input
                      className="rounded border border-line bg-surface-2 p-2"
                      type="password"
                      autoComplete="off"
                      value={key}
                      maxLength={512}
                      disabled={busy}
                      onChange={(e) => setKey(e.target.value)}
                    />
                  </label>
                  <Button
                    disabled={busy || !key}
                    onClick={() =>
                      void run(async () => {
                        const typed = key
                        setKey('')
                        await window.jarvis.secrets.set(setup.secret_name, typed)
                        await load()
                      })
                    }
                  >
                    Save speech key securely
                  </Button>
                </>
              )}
              <blockquote className="whitespace-pre-wrap rounded border border-line p-2 text-sm">
                {text}
              </blockquote>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={busy}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                Send exactly the above reply to {setup.base_url} for speech with voice {setup.voice}{' '}
                in {format.toUpperCase()}.
              </label>
              {!textFits && (
                <p className="text-sm text-muted">
                  This reply exceeds the speech text limit. Ask for a shorter text reply; no text is
                  silently truncated.
                </p>
              )}
              <Button
                disabled={!consent || !setup.key_set || !text.trim() || !textFits || busy}
                onClick={() =>
                  void run(async () => {
                    replaceAudio(null)
                    const out = await api<{ content_type: string; base64: string }>(
                      'POST',
                      '/speech/synthesize',
                      {
                        revision: setup.revision,
                        text,
                        approved: true
                      }
                    )
                    const expectedType = format === 'wav' ? 'audio/wav' : 'audio/mpeg'
                    if (out.content_type !== expectedType || out.base64.length > 5_592_408)
                      throw Error('invalid speech')
                    const bytes = Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0))
                    if (bytes.length > 4 * 1024 * 1024) throw Error('invalid speech')
                    if (alive.current)
                      replaceAudio(URL.createObjectURL(new Blob([bytes], { type: expectedType })))
                  })
                }
              >
                Generate speech
              </Button>
              {audio && <audio aria-label="Generated speech" controls preload="none" src={audio} />}
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              Speech unavailable. Check the saved setup or available credits.
            </p>
          )}
        </>
      )}
    </div>
  )
}
