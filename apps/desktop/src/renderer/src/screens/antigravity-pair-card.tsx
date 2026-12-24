import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Pair = { capability: string; server_url: string; expires_in_seconds: number }
type Status = { active: boolean; proposal: string | null }

export function AntigravityPairCard(): React.JSX.Element {
  const [allowed, setAllowed] = useState(false)
  const [allowIntention, setAllowIntention] = useState(false)
  const [allowMods, setAllowMods] = useState(false)
  const [pair, setPair] = useState<Pair | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      await action()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="text-xl font-semibold">Pair Antigravity CLI</h3>
      <p className="text-sm text-muted">
        Optional same-device MCP connection. The external assistant can read six daily aggregate
        facts and suggest a screen for you to open. It may send those facts to its own model. No
        access to files, passwords, commands or study-data editing.
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowed}
          disabled={busy}
          onChange={(event) => setAllowed(event.target.checked)}
        />
        Allow the local MCP client to receive these aggregate facts for up to ten minutes
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowIntention}
          disabled={busy || !allowed}
          onChange={(event) => setAllowIntention(event.target.checked)}
        />
        Also allow tomorrow-intention proposals, which must be confirmed locally in JARVIS
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowMods}
          disabled={busy || !allowed}
          onChange={(event) => setAllowMods(event.target.checked)}
        />
        Also allow experience mod proposals, never applied without local owner review. Pairing
        expiry, revocation, replacement or use of all 30 calls invalidates pending agent mods.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!allowed || busy}
          onClick={() =>
            void run(async () => {
              setAllowed(false)
              setAllowIntention(false)
              setAllowMods(false)
              setPair(
                await api<Pair>('POST', '/antigravity/pair', {
                  approved: true,
                  allow_intention: allowIntention,
                  allow_mods_proposals: allowMods
                })
              )
              setStatus({ active: true, proposal: null })
            })
          }
        >
          Create temporary pairing
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api('POST', '/antigravity/revoke')
              setPair(null)
              setStatus({ active: false, proposal: null })
            })
          }
        >
          Revoke pairing
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const next = await api<Status>('GET', '/antigravity/status')
              setStatus(next)
              if (!next.active) setPair(null)
            })
          }
        >
          Check pairing and suggestion
        </Button>
      </div>
      {status && (
        <p className="text-sm text-muted">
          {status.active ? 'Pairing active' : 'No active pairing'}
          {status.proposal ? `. Suggested screen: ${status.proposal} (open manually).` : ''}
        </p>
      )}
      {pair && (
        <div className="space-y-2">
          <p className="text-sm">
            Copy to your temporary Antigravity MCP configuration manually. This includes a
            short-lived capability. Do not commit, share in chat, or persist it in a public file.
            Revoke it when finished. Expiry is server-enforced; refresh status to check.
          </p>
          <label className="block text-sm">
            Temporary MCP configuration
            <textarea
              className="mt-1 w-full rounded border border-line bg-app-bg p-2 font-mono text-xs"
              readOnly
              rows={8}
              value={JSON.stringify(
                {
                  mcpServers: {
                    'jarvis-temporary': {
                      serverUrl: pair.server_url,
                      headers: { Authorization: `Bearer ${pair.capability}` }
                    }
                  }
                },
                null,
                2
              )}
            />
          </label>
        </div>
      )}
      {error && <p role="alert">Pairing unavailable. Check that the app sidecar is running.</p>}
    </Card>
  )
}
