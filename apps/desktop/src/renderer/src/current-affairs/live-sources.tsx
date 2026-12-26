import { useEffect, useRef, useState } from 'react'
import {
  checkCurrentAffairsSources,
  switchCurrentAffairsSource,
  type CurrentAffairsRegistry,
  type CurrentAffairsSource
} from '../api/current-affairs'
import { ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'

const link = 'font-medium underline decoration-line underline-offset-4 hover:decoration-current'
const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata'
})
const at = (value: string | null): string =>
  value ? `${when.format(new Date(value))} IST` : 'never'

type Props = {
  sources: readonly CurrentAffairsSource[]
  onRegistry: (registry: CurrentAffairsRegistry) => void
  onChecked: () => void
}

export function LiveSources(props: Props): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain || props.sources.length === 0) return null
  return <LiveSourcesCurrent key={privacyRevision} {...props} />
}

function LiveSourcesCurrent({ sources, onRegistry, onChecked }: Props): React.JSX.Element {
  const [asking, setAsking] = useState('')
  const [termsRead, setTermsRead] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const checkable = sources.filter((source) => source.kind !== 'manual')
  const manual = sources.filter((source) => source.kind === 'manual')
  const on = checkable.filter((source) => source.live.enabled)

  async function run(
    name: string,
    work: () => Promise<CurrentAffairsRegistry>,
    done: (registry: CurrentAffairsRegistry) => void
  ): Promise<void> {
    if (busy) return
    setBusy(name)
    setError('')
    setMessage('')
    try {
      const registry = await work()
      if (!mounted.current) return
      onRegistry(registry)
      done(registry)
    } catch (failure) {
      if (!mounted.current) return
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : 'That did not work. Try again.')
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  const turn = (source: CurrentAffairsSource, enabled: boolean): void =>
    void run(
      source.id,
      () => switchCurrentAffairsSource(source.id, enabled, enabled && termsRead),
      () => {
        setAsking('')
        setTermsRead(false)
        setMessage(
          enabled
            ? `${source.name} is on. Choose Check now for a single refresh.`
            : `${source.name} is off.`
        )
      }
    )

  const check = (): void => {
    const before = new Map(on.map((source) => [source.id, source.live.last_attempt]))
    void run('check', checkCurrentAffairsSources, (registry) => {
      const live = registry.sources.filter((source) => source.live.enabled)
      const visited = live.filter((source) => source.live.last_attempt !== before.get(source.id))
      const failed = visited.filter((source) => source.live.error).length
      const fresh = visited.reduce((sum, source) => sum + source.live.new_items, 0)
      setMessage(
        visited.length === 0
          ? 'Nothing was checked: these sources were checked a moment ago or asked us to wait.'
          : `${fresh} new from ${visited.length} checked.${failed ? ` ${failed} had a problem, shown below.` : ''}`
      )
      onChecked()
    })
  }

  return (
    <Card role="region" aria-label="Live sources" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">Live sources</h2>
          <p className="mt-1 text-sm text-muted">
            Only approved sources can be turned on, each after you read its terms. Check now
            contacts them once; no automatic checks run. Official listing sources save only the
            headline, the date on the official listing and the official link — no summary.
          </p>
        </div>
        <Button variant="primary" disabled={!!busy || on.length === 0} onClick={check}>
          {busy === 'check' ? 'Checking…' : 'Check now'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-muted">
          {message}
        </p>
      )}
      <ul className="divide-y divide-line">
        {checkable.map((source) => (
          <li key={source.id} className="space-y-2 py-3 text-sm" aria-label={source.name}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 font-medium">
                {source.name} · {source.live.enabled ? 'On' : 'Off'}
                {source.headline_only &&
                  ` · headline, date and official link only${
                    source.check_every_days >= 365
                      ? ' · yearly'
                      : source.check_every_days > 1
                        ? ` · every ${source.check_every_days} days`
                        : ''
                  }`}
              </p>
              {!source.live.approved ? (
                <span>Publisher review and owner approval required</span>
              ) : source.live.enabled ? (
                <Button disabled={!!busy} onClick={() => turn(source, false)}>
                  Turn off {source.name}
                </Button>
              ) : (
                <Button
                  disabled={!!busy}
                  aria-expanded={asking === source.id}
                  onClick={() => {
                    setAsking(asking === source.id ? '' : source.id)
                    setTermsRead(false)
                  }}
                >
                  {asking === source.id ? 'Cancel' : `Turn on ${source.name}…`}
                </Button>
              )}
            </div>
            {(source.live.enabled || source.live.last_attempt) && (
              <p className="text-xs text-muted">
                Last success: {at(source.live.last_success)}
                {source.live.skipped > 0 && ` · ${source.live.skipped} unusable items skipped`}
              </p>
            )}
            {source.live.error && (
              <p className="break-words text-xs text-danger">Last problem: {source.live.error}</p>
            )}
            {asking === source.id && (
              <div className="space-y-2 rounded-lg border border-line p-3">
                <p className="text-muted">{source.licence_note}</p>
                {source.copyright_url && (
                  <a
                    className={link}
                    href={source.copyright_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open publisher terms
                  </a>
                )}
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={termsRead}
                    disabled={!!busy}
                    onChange={(event) => setTermsRead(event.target.checked)}
                  />
                  I read the publisher’s terms and want this app to contact {source.name}.
                </label>
                <Button
                  variant="primary"
                  disabled={!termsRead || !!busy}
                  onClick={() => turn(source, true)}
                >
                  Turn on
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {manual.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            {manual.length} sources to open yourself
          </summary>
          <p className="mt-2 text-xs text-muted">
            The app never contacts these: their terms forbid it, or no feed address and terms could
            be confirmed.
          </p>
          <ul className="mt-2 space-y-2">
            {manual.map((source) => (
              <li key={source.id}>
                <a
                  className={link}
                  href={source.catalogue_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {source.name}
                </a>
                <p className="text-xs text-muted">{source.licence_note}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
