import { useCallback, useEffect, useState } from 'react'
import { reason } from '../api/library-folder'
import {
  checkTelegram,
  getTelegram,
  removeTelegramChannel,
  setTelegramOptions,
  type FileType,
  type TelegramStatus
} from '../api/telegram'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { ChannelFinder } from './channel-finder'
import { ChannelPicker } from './channel-picker'
import { SignIn } from './sign-in'

const POLL_MS = 4000
const TYPES: Record<FileType, string> = { pdf: 'PDF', docx: 'Word (.docx)', epub: 'E-book (.epub)' }

export type Accept = (status: TelegramStatus) => void
/** Runs one request, shows its error, and takes the new status it returns. */
export type Run = (work: () => Promise<TelegramStatus | void>) => Promise<void>

export function TelegramCard(): React.JSX.Element | null {
  const [status, setStatus] = useState<TelegramStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    const refresh = async (): Promise<void> => {
      if (document.hidden) return
      try {
        const next = await getTelegram()
        if (alive) setStatus(next)
      } catch {
        // The library screen already says when the service is not reachable.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  const run: Run = useCallback(async (work) => {
    setBusy(true)
    setError(null)
    try {
      setStatus((await work()) ?? (await getTelegram()))
    } catch (e) {
      setError(reason(e, 'Could not do that. Nothing was changed.'))
    } finally {
      setBusy(false)
    }
  }, [])

  if (!status) return null
  const signedIn = status.account === 'signed_in'

  return (
    <Card className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold">Telegram library</h2>
        <p className="text-sm text-muted">
          New study files from channels you choose wait here as suggestions. Nothing enters your
          library until you save it.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!status.installed ? (
        <p className="text-sm">
          The Telegram part is not installed on this computer. In the app folder{' '}
          <code>apps/sidecar</code>, run <code>uv sync --extra telegram</code>, then restart Jarvis.
          Everything else works without it.
        </p>
      ) : !signedIn ? (
        <SignIn status={status} busy={busy} run={run} />
      ) : (
        <>
          <p role="status" className="text-sm text-muted">
            {status.waiting_until
              ? `Telegram asked Jarvis to wait until ${new Date(status.waiting_until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. It goes on by itself after that.`
              : status.busy
                ? `Now ${status.busy}.`
                : status.message || 'Signed in.'}
          </p>
          {status.library !== 'ready' && (
            <p className="text-sm text-warning">
              {status.library === 'no_folder'
                ? 'Choose a library folder in the Library folder card, so that saved files have a place.'
                : 'Folder import is paused. Saved files wait in the folder until you turn it on.'}
            </p>
          )}
          <section aria-label="Your channels" className="flex flex-col gap-2">
            <h3 className="font-semibold">Your channels</h3>
            {status.channels.length === 0 && (
              <p className="text-sm text-muted">
                None yet. Pick from your Telegram, or find new ones below.
              </p>
            )}
            <ul>
              {status.channels.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-4 border-b border-line py-2 text-sm last:border-0"
                >
                  <div className="min-w-0">
                    <p className="break-words">{c.title}</p>
                    <p className="text-muted">
                      {[
                        c.origin === 'finder' && 'Read without joining',
                        c.held_back > 0 && `${c.held_back} doubtful or repeated held back`,
                        c.protected_skipped > 0 && `${c.protected_skipped} protected skipped`,
                        !c.checked_at && 'Not checked yet'
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {c.message && <p className="text-warning">{c.message}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    aria-label={`Remove ${c.title}`}
                    disabled={busy}
                    onClick={() => run(() => removeTelegramChannel(c.id))}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <ChannelPicker run={run} />
              {status.channels.length > 0 && (
                <Button
                  disabled={busy || !!status.busy || !!status.waiting_until}
                  onClick={() => run(checkTelegram)}
                >
                  Check now
                </Button>
              )}
            </div>
          </section>
          <ChannelFinder run={run} blocked={!!status.waiting_until} />
          <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-sm" disabled={busy}>
            <legend className="mb-1 font-semibold">Suggest these files</legend>
            {(Object.keys(TYPES) as FileType[]).map((type) => {
              const on = status.types.includes(type)
              const next = on ? status.types.filter((t) => t !== type) : [...status.types, type]
              return (
                <label key={type} className="flex min-h-10 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={next.length === 0}
                    onChange={() => run(() => setTelegramOptions(next, status.auto))}
                  />
                  {TYPES[type]}
                </label>
              )
            })}
            <label className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                checked={status.auto}
                onChange={() => run(() => setTelegramOptions(status.types, !status.auto))}
              />
              Check about every hour while Jarvis is open
            </label>
          </fieldset>
          <p className="text-sm text-muted">
            Changes apply to files posted from now on. Only PDFs open inside Jarvis; other files are
            kept in the library folder.
          </p>
          {status.learned.length > 0 && (
            <p className="text-sm text-muted">
              From your skips, Jarvis now holds back files mostly about: {status.learned.join(', ')}
              .
            </p>
          )}
          <SignOut busy={busy} run={run} />
        </>
      )}
    </Card>
  )
}

function SignOut({ busy, run }: { busy: boolean; run: Run }): React.JSX.Element {
  const [sure, setSure] = useState(false)
  if (!sure)
    return (
      <Button variant="ghost" className="self-start" onClick={() => setSure(true)}>
        Sign out of Telegram
      </Button>
    )
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p>This also removes your channel list and waiting files. Saved files stay.</p>
      <Button
        variant="danger"
        disabled={busy}
        onClick={() =>
          run(async () => {
            await window.jarvis.ext?.telegram?.logout()
          })
        }
      >
        Sign out
      </Button>
      <Button variant="ghost" onClick={() => setSure(false)}>
        Keep
      </Button>
    </div>
  )
}
