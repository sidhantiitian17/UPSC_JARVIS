import { useState } from 'react'
import {
  activateOptionalVersion,
  getOwnerStatus,
  ownerError,
  removeOptionalVersion,
  rollBackOptional,
  type OptionalStatus
} from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Pending = { label: string; warning: string; act: () => Promise<OptionalStatus> }

async function roster(): Promise<string> {
  const { roster_sha256 } = await getOwnerStatus()
  if (!roster_sha256) throw new Error('syllabus not loaded')
  return roster_sha256
}

const SWITCH_WARNING =
  'This changes the active syllabus. Saved approvals, source references and topic schedules will ask to be confirmed again. Study records are kept.'

/** Saved versions of the owner's optional subject. Every change needs a second, explicit press. */
export function OptionalVersions({
  status,
  onStatus,
  onSwitched
}: {
  status: OptionalStatus
  onStatus: (next: OptionalStatus) => void
  onSwitched: () => Promise<void>
}): React.JSX.Element | null {
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function confirm(): Promise<void> {
    if (!pending || busy) return
    setBusy(true)
    setError('')
    try {
      onStatus(await pending.act())
      await onSwitched()
    } catch (e) {
      setError(ownerError(e))
    } finally {
      setPending(null)
      setBusy(false)
    }
  }

  if (!status.versions.length && !status.active_damaged && !status.damaged && !status.can_roll_back)
    return null
  const name = (titles: string[]): string => titles.join(' and ')
  return (
    <Card>
      <section aria-label="Saved optional subjects" className="space-y-3">
        <h2 className="text-lg font-semibold">Saved optional subjects</h2>
        {status.active_damaged && (
          <p className="text-sm text-danger">
            The version you were using could not be read, so it is not active. The rest of the
            syllabus is unaffected.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <ul className="space-y-2 text-sm">
          {status.versions.map((v) => (
            <li key={v.overlay_digest} className="space-y-2 rounded border border-line p-3">
              <p className="break-words font-medium">{name(v.titles)}</p>
              <p className="text-xs text-muted">
                {v.node_count} items · saved {new Date(v.saved_at).toLocaleString()} ·{' '}
                {v.active ? 'in use' : 'not in use'} · {v.overlay_digest.slice(0, 8)}
              </p>
              <div className="flex flex-wrap gap-2">
                {v.active ? (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      setPending({
                        label: `Stop using ${name(v.titles)}`,
                        warning: SWITCH_WARNING,
                        act: async () => activateOptionalVersion(null, await roster())
                      })
                    }
                  >
                    Stop using
                  </Button>
                ) : (
                  <>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        setPending({
                          label: `Use ${name(v.titles)}`,
                          warning: SWITCH_WARNING,
                          act: async () => activateOptionalVersion(v.overlay_digest, await roster())
                        })
                      }
                    >
                      Use this version
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        setPending({
                          label: `Delete the saved version ${name(v.titles)}`,
                          warning: 'The saved version is deleted for good.',
                          act: () => removeOptionalVersion(v.overlay_digest)
                        })
                      }
                    >
                      Delete version
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        {status.can_roll_back && (
          <Button
            disabled={busy}
            onClick={() =>
              setPending({
                label: 'Go back to the earlier state',
                warning: SWITCH_WARNING,
                act: async () => rollBackOptional(status.active, await roster())
              })
            }
          >
            Go back to the earlier state
          </Button>
        )}
        {pending && (
          <div
            role="group"
            aria-label="Confirm change"
            className="space-y-2 rounded border border-warning p-3 text-sm"
          >
            <p className="break-words font-medium">{pending.label}?</p>
            <p className="text-muted">{pending.warning}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy} onClick={() => void confirm()}>
                Confirm
              </Button>
              <Button variant="ghost" autoFocus disabled={busy} onClick={() => setPending(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </section>
    </Card>
  )
}
