import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Consent = components['schemas']['Consent']
type View = components['schemas']['ConsentView']

export function ProactiveConsentCard(): React.JSX.Element {
  const [view, setView] = useState<View | null>(null)
  const [provider, setProvider] = useState<Consent['provider']>('antigravity')
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const refresh = async (): Promise<void> => {
    setBusy(true)
    setError(false)
    setApproved(false)
    try {
      const result = await api<View>('GET', '/study-agent/proactive/consent')
      setView(result)
      setProvider(result.provider)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const save = async (enabled: boolean): Promise<void> => {
    if (enabled && (!approved || !view)) return
    setBusy(true)
    setError(false)
    try {
      const request: Consent = {
        expected_revision: view?.revision ?? null,
        provider,
        enabled,
        confirmed: true
      }
      setView(await api<View>('PUT', '/study-agent/proactive/consent', request))
      setApproved(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Proactive AI coaching</h3>
      <p className="text-sm text-muted">
        This allows one short AI study tip a day. The Agent screen asks for it while the app is
        open, through your own AI router, once proactive help is on there. The local daily brief
        works without it. Google Antigravity cannot do this yet.
      </p>
      <Button onClick={refresh} disabled={busy}>
        {view ? 'Refresh coaching settings' : 'Open coaching settings'}
      </Button>
      {view && (
        <>
          <p role="status">
            Recurring consent: {view.enabled ? 'saved' : 'off'} · provider: {view.provider} ·
            worker: {view.worker_connected ? 'connected' : 'not connected'}
          </p>
          <label>
            Provider
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.currentTarget.value as Consent['provider'])
                setApproved(false)
              }}
              disabled={busy}
              className="block bg-app-bg border border-line rounded p-2"
            >
              <option value="antigravity">Google Antigravity</option>
              <option value="freellmapi">Your AI router, FreeLLMAPI or OmniRoute</option>
            </select>
          </label>
          <p className="text-sm">
            At most one daily request may use only counts of ended sessions, checked gate passes,
            review ratings, scored PYQs, Mains submissions and today&apos;s committed-plan flag. No
            document, chat, title or credential is included. No silent provider switch.
          </p>
          <label className="flex gap-2 items-center text-sm">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
              disabled={busy}
            />
            I explicitly consent to this recurring aggregate-only request for the selected provider.
          </label>
          <Button disabled={busy || !approved} onClick={() => save(true)}>
            Save recurring consent
          </Button>
          <Button disabled={busy} onClick={() => save(false)}>
            Disable recurring coaching
          </Button>
        </>
      )}
      {error && (
        <>
          <p role="alert" className="text-sm text-danger">
            Could not read or update local coaching consent. No request is sent.
          </p>
          {!view && (
            <Button disabled={busy} onClick={() => save(false)}>
              Disable saved consent
            </Button>
          )}
        </>
      )}
    </Card>
  )
}
