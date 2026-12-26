import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { AgyBrainChat } from './agy-brain-chat'
import { CoachSpeech } from './coach-speech'
import { ModsPanel } from '../mods/mods-panel'
import { isLocalCommand } from '../mods/mods-command'

type Setup = {
  base_url: string
  model: string
  revision: string
  secret_name: string
  key_set: boolean
}

export function CoachChat(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [grounding, setGrounding] = useState<{
    verified_minutes_today: number
    due_reviews: number
    recall_waiting: boolean
    notice: string
  } | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [customization, setCustomization] = useState<{ command: string; id: number } | null>(null)
  const customize = (command: string): void => {
    setApproved(false)
    setAnswer('')
    setGrounding(null)
    // A command typed at either provider composer is held locally until the owner explicitly previews it.
    setCustomization((previous) => ({ command, id: (previous?.id ?? 0) + 1 }))
  }
  const dirty = setup?.base_url !== url || setup?.model !== model

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setStatus('')
    try {
      await work()
    } catch {
      setApproved(false)
      setStatus('Request failed. Check the saved router, connection and remaining quota.')
    } finally {
      setBusy(false)
    }
  }
  const load = async (): Promise<void> => {
    const saved = await api<Setup | null>('GET', '/coach/setup')
    setSetup(saved)
    setUrl(saved?.base_url ?? '')
    setModel(saved?.model ?? '')
    setApproved(false)
  }

  return (
    <section className="flex w-full flex-col gap-3 border-t border-line pt-3">
      <Button
        onClick={() => {
          setOpen(!open)
          setKey('')
          setApproved(false)
          setAnswer('')
          setGrounding(null)
          if (!open) void run(load)
        }}
        disabled={busy}
      >
        {open ? 'Close AI study chat' : 'Open AI study chat'}
      </Button>
      {open && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            Use your chosen OpenAI-compatible router. A local gateway may send data onward. No
            request is automatic. Quotas, availability and pricing depend on your provider.
          </p>
          <label className="flex flex-col gap-1 text-sm">
            Router base URL
            <input
              className="rounded border border-line bg-surface-2 p-2"
              value={url}
              placeholder="Exact base URL from your router"
              onChange={(e) => {
                setUrl(e.target.value)
                setApproved(false)
              }}
              maxLength={256}
              disabled={busy}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Model ID
            <input
              className="rounded border border-line bg-surface-2 p-2"
              value={model}
              onChange={(e) => {
                setModel(e.target.value)
                setApproved(false)
              }}
              maxLength={128}
              disabled={busy}
            />
          </label>
          <Button
            disabled={busy || !url.trim() || !model.trim()}
            onClick={() =>
              void run(async () => {
                const saved = await api<Setup>('PUT', '/coach/setup', {
                  base_url: url.trim(),
                  model: model.trim()
                })
                setSetup(saved)
                setUrl(saved.base_url)
                setModel(saved.model)
                setApproved(false)
                setKey('')
                setAnswer('')
                setGrounding(null)
                setStatus('Router saved. Configure its own key below.')
                // Never retire the old native credential until the server confirms a new route.
                if (setup && setup.secret_name !== saved.secret_name) {
                  try {
                    await window.jarvis.secrets.delete(setup.secret_name)
                  } catch {
                    setStatus('Router saved; old key is inactive but encrypted key cleanup failed.')
                  }
                }
              })
            }
          >
            Save router
          </Button>
          {setup && !dirty && (
            <>
              <p className="text-sm">
                {setup.key_set ? 'A key is configured for this route.' : 'No key configured.'}
              </p>
              <label className="flex flex-col gap-1 text-sm">
                Router API key
                <input
                  className="rounded border border-line bg-surface-2 p-2"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  maxLength={512}
                  disabled={busy}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!key || busy}
                  onClick={() =>
                    void run(async () => {
                      const typed = key
                      setKey('')
                      await window.jarvis.secrets.set(setup.secret_name, typed)
                      await load()
                    })
                  }
                >
                  Save key securely
                </Button>
                {setup.key_set && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await window.jarvis.secrets.delete(setup.secret_name)
                        await load()
                        setAnswer('')
                        setGrounding(null)
                      })
                    }
                  >
                    Remove router key
                  </Button>
                )}
              </div>
              <label className="flex flex-col gap-1 text-sm">
                Study question
                <textarea
                  className="rounded border border-line bg-surface-2 p-2"
                  value={question}
                  maxLength={500}
                  onChange={(e) => {
                    setQuestion(e.target.value)
                    setApproved(false)
                  }}
                  disabled={busy}
                />
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                  disabled={busy || isLocalCommand(question)}
                />
                Send this question, today&apos;s verified minutes, allowed due-review count and
                waiting-recall status to {setup.base_url}. Do not paste private documents or
                credentials.
              </label>
              <Button
                disabled={
                  busy ||
                  (!isLocalCommand(question) && (!setup.key_set || !question.trim() || !approved))
                }
                onClick={() => {
                  if (isLocalCommand(question)) {
                    customize(question)
                    return
                  }
                  void run(async () => {
                    setApproved(false)
                    setAnswer('')
                    setGrounding(null)
                    const res = await api<{
                      answer: string
                      grounding: {
                        verified_minutes_today: number
                        due_reviews: number
                        recall_waiting: boolean
                        notice: string
                      }
                    }>('POST', '/coach/ask', {
                      revision: setup.revision,
                      question,
                      approved: true
                    })
                    setAnswer(res.answer)
                    setGrounding(res.grounding)
                  })
                }}
              >
                {isLocalCommand(question) ? 'Preview local command' : 'Ask study coach'}
              </Button>
              {answer && (
                <>
                  <p className="whitespace-pre-wrap rounded border border-line p-3" role="status">
                    {answer}
                  </p>
                  {grounding && (
                    <p className="text-xs text-muted">
                      Based on: {grounding.verified_minutes_today} verified minutes today,{' '}
                      {grounding.due_reviews} due reviews
                      {grounding.recall_waiting ? ', a recall check waiting' : ''}.{' '}
                      {grounding.notice}
                    </p>
                  )}
                  <CoachSpeech key={answer} text={answer} />
                </>
              )}
            </>
          )}
          {status && (
            <p role="alert" className="text-sm text-muted">
              {status}
            </p>
          )}
        </div>
      )}
      <AgyBrainChat onCustomize={customize} />
      <Button onClick={() => (customization ? setCustomization(null) : customize(''))}>
        {customization ? 'Close Customize JARVIS' : 'Customize JARVIS'}
      </Button>
      {customization && (
        <ModsPanel key={customization.id} chatMode initialCommand={customization.command} />
      )}
    </section>
  )
}
