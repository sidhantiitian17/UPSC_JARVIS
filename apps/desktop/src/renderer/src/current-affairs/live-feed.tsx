import { useState } from 'react'
import { featureRequests, type LiveFeedResult } from '@jarvis/shared'
import { api } from '../api/client'
import type { CurrentAffairsSource } from '../api/current-affairs'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const failures = {
  blocked: 'Refresh blocked. No headlines were saved. You can still import a local snapshot.',
  unavailable: 'Feed unavailable. Try again later or import a local snapshot.',
  invalid: 'This feed was not a supported RSS or Atom document.'
}

export function LiveFeed({
  source,
  approved,
  onRefresh
}: {
  source: CurrentAffairsSource
  approved: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const [consent, setConsent] = useState(false)
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')

  async function refresh(): Promise<void> {
    if (!approved || !consent || pending) return
    setConsent(false)
    setPending(true)
    setStatus('')
    try {
      const request = featureRequests.refresh(source.id, true)
      const result = await api<LiveFeedResult>(request.method, request.path, request.body)
      if (result.kind === 'refreshed') {
        const label = result.duplicates === 1 ? 'duplicate' : 'duplicates'
        setStatus(`Live refresh: ${result.imported} saved, ${result.duplicates} ${label}.`)
        onRefresh()
      } else {
        setStatus(failures[result.kind])
      }
    } catch {
      setStatus(failures.unavailable)
    } finally {
      setPending(false)
    }
  }

  if (!approved) {
    return (
      <p className="text-sm text-muted">
        Live refresh is off for {source.name}. Publisher review and owner approval are required.
      </p>
    )
  }
  return (
    <Card role="region" aria-label="Live refresh">
      <h2 className="text-lg font-semibold">Live refresh</h2>
      <p className="mt-1 text-sm text-muted">
        Check publisher rules and save only titles, links and dates. No articles will be opened.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={consent}
            disabled={pending}
            onChange={(event) => setConsent(event.currentTarget.checked)}
          />
          Fetch {source.name} once
        </label>
        <Button disabled={!consent || pending} onClick={() => void refresh()}>
          {pending ? 'Refreshing…' : 'Refresh feed'}
        </Button>
        <span role="status" className="text-sm">
          {status}
        </span>
      </div>
    </Card>
  )
}
