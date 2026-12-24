import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Setup = components['schemas']['LocalSetupOut']
type Ping = components['schemas']['AiTestOut']
const route = '/settings/local-model'

export function LocalModelCard({ onSaved }: { onSaved: () => void }): React.JSX.Element {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [endpoint, setEndpoint] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ping, setPing] = useState<Ping | null>(null)
  const [reload, setReload] = useState(0)
  const accept = (s: Setup): void => {
    setSetup(s)
    setEndpoint(s.endpoint)
    setModel(s.model)
  }
  useEffect(() => {
    let active = true
    api<Setup>('GET', route)
      .then((s) => {
        if (active) accept(s)
      })
      .catch(() => {
        if (active) setError('Could not load local model settings.')
      })
    return () => {
      active = false
    }
  }, [reload])

  const dirty = Boolean(
    setup && (!setup.saved || endpoint !== setup.endpoint || model !== setup.model)
  )
  const describe = (e: unknown): string =>
    e instanceof ApiError && e.status === 409
      ? 'Settings changed or the target is not saved. Reload settings before trying again.'
      : e instanceof ApiError && e.status === 422
        ? 'Enter a literal loopback address and a valid installed model tag.'
        : 'Could not complete the local model action.'
  const save = async (study_enabled: boolean, useSaved = false): Promise<void> => {
    if (!setup) return
    setBusy(true)
    setError('')
    setPing(null)
    try {
      accept(
        await api<Setup>('PUT', route, {
          revision: setup.revision,
          endpoint: useSaved ? setup.endpoint : endpoint,
          model: useSaved ? setup.model : model,
          study_enabled
        })
      )
      onSaved()
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }
  const test = async (): Promise<void> => {
    if (!setup || dirty) return
    setBusy(true)
    setError('')
    setPing(null)
    try {
      setPing(await api<Ping>('POST', '/llm/test-local', { revision: setup.revision }))
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <div>
        <h2 className="text-xl font-semibold">Local model</h2>
        <p className="mt-1 text-sm text-muted">
          Use an installed, OpenAI-compatible model service on this computer. No keys, downloads or
          automatic discovery.
        </p>
      </div>
      {setup && (
        <>
          <p className="rounded-lg bg-surface-2 p-3 text-sm" role="status">
            {setup.needs_repair
              ? 'Saved settings are invalid. Study model use is blocked until you save and re-enable.'
              : setup.manual_local_active
                ? 'Manual routing configuration is active. Saving here switches to profile-managed setup.'
                : setup.study_enabled
                  ? 'Local study use is enabled for the saved target.'
                  : 'Local study use is off.'}
          </p>
          <label className="flex flex-col gap-1 text-sm">
            Local endpoint
            <input
              className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
              type="text"
              spellCheck={false}
              value={endpoint}
              disabled={busy}
              onChange={(e) => {
                setEndpoint(e.target.value)
                setPing(null)
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Local model tag
            <input
              className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
              type="text"
              spellCheck={false}
              value={model}
              placeholder="Installed model tag (e.g. llama3.2:3b)"
              disabled={busy}
              onChange={(e) => {
                setModel(e.target.value)
                setPing(null)
              }}
            />
          </label>
          <p className="text-sm text-muted">
            Save without enabling study use. Test sends synthetic text only to this saved service.
            Only enable study use if you trust that service not to forward or retain study text.
            Tagging may then send source excerpts locally; Mains still asks for consent separately.
            Scored recall stays deterministic.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !dirty || !endpoint.trim() || !model.trim()}
              onClick={() => save(false)}
            >
              Save local model
            </Button>
            <Button disabled={busy || dirty || !setup.saved} onClick={test}>
              Test local model
            </Button>
            <Button
              disabled={busy || !setup.saved || (dirty && !setup.study_enabled)}
              onClick={() => save(!setup.study_enabled, setup.study_enabled)}
            >
              {setup.study_enabled ? 'Disable local study use' : 'Enable local study use'}
            </Button>
          </div>
          {dirty && setup.study_enabled && (
            <p className="text-sm text-muted">
              Saving these edits will switch study use off. Unsaved edits do not change the active
              target. Disable discards unsaved edits and turns off the saved model immediately.
            </p>
          )}
          {ping && (
            <p role="status" className={ping.ok ? 'text-sm text-success' : 'text-sm text-danger'}>
              {ping.ok ? `${ping.provider} (${ping.model}): ${ping.text}` : ping.error}
            </p>
          )}
        </>
      )}
      {error && (
        <div className="text-sm text-danger">
          <p role="alert">{error}</p>
          <Button
            variant="ghost"
            onClick={() => {
              setError('')
              setPing(null)
              setReload((n) => n + 1)
            }}
            disabled={busy}
          >
            Reload local settings
          </Button>
        </div>
      )}
    </Card>
  )
}
