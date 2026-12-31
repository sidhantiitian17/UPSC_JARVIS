import { useEffect, useRef, useState } from 'react'
import type { AgyBrainApi } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { CoachSpeech } from './coach-speech'
import { isLocalCommand } from '../mods/mods-command'

type Status = Awaited<ReturnType<AgyBrainApi['status']>>['kind']
const MESSAGES = {
  not_connected:
    'Antigravity is not connected. The isolated Windows worker and owner sign-in must be verified before use.',
  ready: 'Antigravity worker ready for an explicitly approved question.',
  busy: 'An Antigravity turn is already running.',
  auth_required: 'Antigravity sign-in is required. No automatic login or fallback was attempted.',
  invalid_input: 'Enter a valid approved question.',
  context_unavailable: 'Current local study context could not be verified.',
  cancelled: 'Antigravity response cancelled.',
  failed: 'Antigravity could not complete the text response. No fallback was attempted.'
}
function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}

export function AgyBrainChat({
  onCustomize
}: { onCustomize?: (command: string) => void } = {}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status>('not_connected')
  const [question, setQuestion] = useState('')
  const [approved, setApproved] = useState(false)
  const [reply, setReply] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const request = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (request.current)
        void window.jarvis?.agyBrain?.cancel(request.current).catch(() => undefined)
      request.current = null
    },
    []
  )
  const refresh = async (): Promise<void> => {
    try {
      const value = await window.jarvis.agyBrain.status()
      setStatus(value.kind)
    } catch {
      setStatus('not_connected')
    }
  }
  const ask = async (): Promise<void> => {
    if (isLocalCommand(question)) {
      setApproved(false)
      setReply('')
      if (onCustomize) onCustomize(question)
      else setMessage('Local commands belong in Customize JARVIS, never Antigravity.')
      return
    }
    if (!approved || status !== 'ready' || request.current || !question.trim()) return
    const id = newId()
    request.current = id
    setPending(true)
    setApproved(false)
    setMessage('')
    setReply('')
    try {
      const result = await window.jarvis.agyBrain.ask({ requestId: id, question, approved: true })
      if (request.current !== id) return
      if (result.kind === 'answer') setReply(result.text)
      else {
        setMessage(MESSAGES[result.kind])
        if (
          result.kind === 'auth_required' ||
          result.kind === 'not_connected' ||
          result.kind === 'busy'
        )
          setStatus(result.kind)
      }
    } catch {
      if (request.current === id) setMessage(MESSAGES.failed)
    } finally {
      if (request.current === id) {
        request.current = null
        setPending(false)
      }
    }
  }
  const cancel = (): void => {
    const id = request.current
    if (!id) return
    request.current = null
    setPending(false)
    setMessage(MESSAGES.cancelled)
    void window.jarvis.agyBrain.cancel(id).catch(() => undefined)
  }
  return (
    <section
      className="flex w-full flex-col items-start gap-2 border-t border-line pt-3"
      aria-label="Antigravity study brain"
    >
      <Button
        onClick={() => {
          if (open) cancel()
          setOpen(!open)
          setApproved(false)
          setReply('')
          setMessage('')
          if (!open) void refresh()
        }}
      >
        {open ? 'Close Antigravity study brain' : 'Open Antigravity study brain'}
      </Button>
      {open && (
        <>
          <p className="text-xs text-muted">Powered by Antigravity</p>
          <p className="text-sm text-muted">{MESSAGES[status]}</p>
          <Button disabled={pending} onClick={() => void refresh()}>
            Refresh Antigravity status
          </Button>
          <label className="flex w-full flex-col gap-1 text-sm">
            Antigravity study question
            <textarea
              className="rounded border border-line bg-surface-2 p-2"
              value={question}
              maxLength={500}
              disabled={pending}
              onChange={(e) => {
                setQuestion(e.target.value)
                setApproved(false)
              }}
            />
          </label>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={approved}
              disabled={pending || status !== 'ready' || isLocalCommand(question)}
              onChange={(e) => setApproved(e.target.checked)}
            />
            Send exactly this question and today&apos;s six aggregate study facts to the selected
            Antigravity worker. No documents or tool permissions. Do not paste credentials.
          </label>
          <Button
            disabled={
              pending ||
              (!isLocalCommand(question) && (!approved || status !== 'ready' || !question.trim()))
            }
            onClick={() => void ask()}
          >
            {isLocalCommand(question) ? 'Preview local command' : 'Ask Antigravity'}
          </Button>
          {pending && <Button onClick={cancel}>Cancel Antigravity reply</Button>}
          {reply && (
            <>
              <p className="whitespace-pre-wrap text-sm" role="status">
                {reply}
              </p>
              <p className="text-xs text-muted">
                Optional speech uses your separate FreeLLMAPI-compatible TTS route, not Antigravity
                ACP. It requires a new explicit request.
              </p>
              <CoachSpeech key={reply} text={reply} />
            </>
          )}
          <details className="text-sm text-muted">
            <summary>Antigravity interactive voice (outside JARVIS)</summary>
            <p>
              In your own signed-in Antigravity CLI, start interactive voice with{' '}
              <code>/voice live</code> if supported by your installed version. Google also documents
              dictation and voice mode in its app. JARVIS does not start the CLI, capture your
              microphone, or provide Antigravity ACP audio.
            </p>
          </details>
          {message && (
            <p role="status" className="text-sm text-muted">
              {message}
            </p>
          )}
        </>
      )}
    </section>
  )
}
