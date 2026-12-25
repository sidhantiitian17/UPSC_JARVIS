import { useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useModHost } from '../mods/mod-host-context'
import {
  CAPABILITY_TEXT,
  disableMod,
  enableMod,
  installMod,
  removeMod,
  rollbackMod,
  setModsSafeMode,
  type Capability,
  type InstalledMod,
  type ModDraft,
  type ModManifest,
  type ModsView,
  type VisualSlot
} from '../mods/mod-packages'
import { ThemeSummary } from '../mods/theme-design'
import { readTheme, type ThemeV2 } from '../mods/theme-profile'
import { SCREEN_META } from '../screens'

const SLOT_TEXT: Record<VisualSlot, string> = {
  dashboard: 'a panel under Today',
  side: 'a panel beside every screen',
  band: 'a band above every screen'
}

/** The service writes these sentences for people and bots; anything else gets a plain fallback. */
function reason(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string' ? detail : 'That did not work. Check the list and try again.'
}

function uses(manifest: ModManifest): string {
  const parts = [
    ...manifest.slots.map((slot) => SLOT_TEXT[slot.slot]),
    ...manifest.commands.map((command) => `the command /${command.name}`),
    ...(manifest.theme ? ['a theme you can choose'] : [])
  ]
  return parts.length ? `Adds ${parts.join(', ')}.` : 'Runs in the background.'
}

function PermissionPrompt({
  mod,
  manifest,
  busy,
  onAllow,
  onCancel
}: {
  mod: InstalledMod
  manifest: ModManifest
  busy: boolean
  onAllow: (capabilities: Capability[]) => void
  onCancel: () => void
}): React.JSX.Element {
  const [chosen, setChosen] = useState<Capability[]>(
    mod.enabled ? mod.granted : manifest.capabilities
  )
  return (
    <section
      aria-label={`Permissions for ${manifest.name}`}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-4"
    >
      <h4 className="font-semibold">
        Let {manifest.name} {manifest.version} run?
      </h4>
      {manifest.capabilities.length ? (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-2">It asks to:</legend>
          {manifest.capabilities.map((capability) => (
            <label key={capability} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={chosen.includes(capability)}
                onChange={(event) =>
                  setChosen((all) =>
                    event.target.checked
                      ? [...all, capability]
                      : all.filter((entry) => entry !== capability)
                  )
                }
              />
              {CAPABILITY_TEXT[capability]}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm">It asks for no access to your study data.</p>
      )}
      <p className="text-sm text-muted">
        It cannot read your files, keys or answers, and it has no internet access. This permission
        is for exactly this version; an update asks again.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => onAllow(chosen)}>
          Allow and turn on
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  )
}

type ThemeProposal = { nonce: string; digest: string; theme: ThemeV2 }

/** Goes through the same proposal and undo history as Experience mods in Settings. */
function ThemeChoice({ manifest }: { manifest: ModManifest }): React.JSX.Element | null {
  const [proposal, setProposal] = useState<ThemeProposal | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!manifest.theme) return null

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      await work()
    } catch (error) {
      setProposal(null)
      setNote(reason(error))
    } finally {
      setBusy(false)
    }
  }
  const preview = (): Promise<void> =>
    run(async () => {
      const { revision } = await api<{ revision: string | null }>('GET', '/mods')
      const next = await api<{ nonce: string; digest: string; after: { theme: unknown } }>(
        'POST',
        '/mods/propose/patch',
        { patch: { theme: manifest.theme }, expected_revision: revision }
      )
      const theme = readTheme(next.after.theme)
      if (!theme) throw new Error('unreadable theme')
      setProposal({ nonce: next.nonce, digest: next.digest, theme })
    })
  const settle = (use: boolean): Promise<void> =>
    run(async () => {
      if (!proposal) return
      const { nonce, digest } = proposal
      await api('POST', use ? '/mods/confirm' : '/mods/reject', {
        nonce,
        digest,
        ...(use ? { confirmed: true } : {})
      })
      setProposal(null)
      if (!use) return
      window.dispatchEvent(new Event('jarvis:mods-changed'))
      setNote('Theme saved. To go back, use Undo under Experience mods in Settings.')
    })

  return (
    <div className="flex flex-col gap-2">
      {proposal ? (
        <>
          <ThemeSummary theme={proposal.theme} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => void settle(true)}>
              Use this theme
            </Button>
            <Button disabled={busy} onClick={() => void settle(false)}>
              Keep my current theme
            </Button>
          </div>
        </>
      ) : (
        <Button className="self-start" disabled={busy} onClick={() => void preview()}>
          Preview theme
        </Button>
      )}
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
    </div>
  )
}

export function ModsScreen(): React.JSX.Element {
  const m = SCREEN_META.mods
  const { view, loadError, failures, refresh, change, restart, openCommands } = useModHost()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  const run = async (action: () => Promise<ModsView>): Promise<ModsView | null> => {
    setBusy(true)
    setProblem(null)
    try {
      return await change(action())
    } catch (error) {
      setProblem(reason(error))
      return null
    } finally {
      setBusy(false)
    }
  }
  const install = async (body: Parameters<typeof installMod>[0]): Promise<void> => {
    const known = new Map(view?.mods.map((mod) => [mod.id, mod.digest]))
    const next = await run(() => installMod(body))
    const added = next?.mods.find((mod) => known.get(mod.id) !== mod.digest)
    // Installing never runs anything; the permission question is the next step.
    if (added?.manifest?.entry) setAsking(added.id)
  }
  const pickFolder = async (): Promise<void> => {
    const path = await window.jarvis.pickFolder()
    if (path) await install({ source: 'folder', path })
  }

  const row = (mod: InstalledMod): React.JSX.Element => {
    const { manifest } = mod
    const name = manifest?.name ?? mod.id
    const stopped = Object.keys(failures).some((key) => key.startsWith(`${mod.id}|`))
    const status = mod.damaged
      ? 'Damaged'
      : manifest?.entry
        ? mod.enabled
          ? view?.safe_mode
            ? 'Paused by safe mode'
            : stopped
              ? 'Stopped after an error'
              : 'On'
          : 'Off'
        : 'Theme only'
    return (
      <li key={mod.id}>
        <Card>
          <section aria-label={name} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-semibold">
                {name}{' '}
                <span className="text-sm font-normal text-muted">{manifest?.version ?? ''}</span>
              </h3>
              <span className="text-sm">{status}</span>
            </div>
            {manifest ? (
              <>
                <p className="wrap-anywhere">{manifest.description}</p>
                <p className="text-sm text-muted">
                  {uses(manifest)}
                  {manifest.author && ` Made by ${manifest.author}.`}
                </p>
                {mod.enabled && (
                  <p className="text-sm text-muted">
                    Allowed:{' '}
                    {mod.granted.length
                      ? mod.granted.map((capability) => CAPABILITY_TEXT[capability]).join('; ')
                      : 'no access'}
                    .
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-danger">
                Its files changed or are missing, so it does not run. Install it again, go back to
                the earlier version, or remove it.
              </p>
            )}
            {mod.last_error && (
              <p className="text-sm text-danger wrap-anywhere">Last error: {mod.last_error}</p>
            )}
            {manifest && <ThemeChoice key={mod.digest} manifest={manifest} />}
            {mod.previous_version && manifest?.capabilities.includes('storage') && (
              <p className="text-sm text-muted">
                Each version keeps its own saved data. If you go back to {mod.previous_version}, you
                see what it had saved; anything {manifest.version} saved returns when you come back
                to {manifest.version}.
              </p>
            )}
            {asking === mod.id && manifest ? (
              <PermissionPrompt
                key={mod.digest}
                mod={mod}
                manifest={manifest}
                busy={busy}
                onCancel={() => setAsking(null)}
                onAllow={(capabilities) =>
                  void run(() => enableMod(mod.id, mod.digest, capabilities)).then((next) => {
                    if (!next) return
                    restart(mod.id)
                    setAsking(null)
                  })
                }
              />
            ) : removing === mod.id ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  Remove {name}? Its installed copies, permissions and saved data are deleted. A
                  folder you added yourself stays where it is.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void run(() => removeMod(mod.id)).then((next) => next && setRemoving(null))
                    }
                  >
                    Remove {name}
                  </Button>
                  <Button disabled={busy} onClick={() => setRemoving(null)}>
                    Keep it
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {manifest?.entry && !mod.enabled && (
                  <Button disabled={busy} onClick={() => setAsking(mod.id)}>
                    Turn on
                  </Button>
                )}
                {mod.enabled && (
                  <Button disabled={busy} onClick={() => void run(() => disableMod(mod.id))}>
                    Turn off
                  </Button>
                )}
                {stopped && mod.enabled && !view?.safe_mode && (
                  <Button onClick={() => restart(mod.id)}>Restart</Button>
                )}
                {mod.enabled && !!manifest?.capabilities.length && (
                  <Button disabled={busy} onClick={() => setAsking(mod.id)}>
                    Change permissions
                  </Button>
                )}
                {mod.previous_version && (
                  <Button disabled={busy} onClick={() => void run(() => rollbackMod(mod.id))}>
                    Go back to {mod.previous_version}
                  </Button>
                )}
                <Button variant="ghost" disabled={busy} onClick={() => setRemoving(mod.id)}>
                  Remove
                </Button>
              </div>
            )}
          </section>
        </Card>
      </li>
    )
  }

  const draft = (entry: ModDraft): React.JSX.Element => (
    <li key={`${entry.source}:${entry.id}`}>
      <Card>
        <section
          aria-label={entry.manifest?.name ?? entry.id}
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold wrap-anywhere">
              {entry.manifest?.name ?? entry.id}{' '}
              <span className="text-sm font-normal text-muted">
                {entry.manifest?.version} {entry.source === 'example' ? 'Example' : 'Your folder'}
              </span>
            </h3>
            {entry.manifest ? (
              <p className="text-sm text-muted">
                {entry.manifest.description} {uses(entry.manifest)}
              </p>
            ) : (
              <p className="text-sm text-danger wrap-anywhere">
                Cannot be installed: {entry.error}
              </p>
            )}
          </div>
          {entry.manifest && (
            <Button
              disabled={busy}
              aria-label={`${entry.status === 'update' ? 'Update' : 'Install'} ${entry.manifest.name}`}
              onClick={() => void install({ source: entry.source, id: entry.id })}
            >
              {entry.status === 'update' ? 'Update' : 'Install'}
            </Button>
          )}
        </section>
      </Card>
    </li>
  )

  const drafts = view?.drafts.filter((entry) => entry.status !== 'installed') ?? []
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{m.label}</h1>
        <p className="mt-1 text-muted">{m.description}</p>
      </header>
      {(problem ?? loadError) && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {problem ?? loadError}
        </div>
      )}
      {!view && !loadError && <p role="status">Loading mods…</p>}
      {!view && loadError && (
        <Button className="self-start" onClick={() => void refresh()}>
          Try again
        </Button>
      )}
      {view?.state_unreadable && (
        <p role="alert" className="text-sm text-danger">
          The saved list of mods could not be read, so no mod runs. Installing a mod starts a new
          list.
        </p>
      )}
      {view && (
        <>
          <Card>
            <section aria-label="Safe mode" className="flex flex-col gap-2">
              <label className="flex items-center gap-3 font-semibold">
                <input
                  type="checkbox"
                  checked={view.safe_mode}
                  disabled={busy || view.safe_mode_forced}
                  onChange={(event) => {
                    const on = event.target.checked
                    void run(() => setModsSafeMode(on))
                  }}
                />
                Safe mode: run no mods
              </label>
              <p className="text-sm text-muted">
                {view.safe_mode_forced
                  ? 'The app was started in safe mode. Restart it normally to use mods.'
                  : 'Your permissions are kept. If a mod ever blocks the app, start it with --jarvis-safe-mode.'}
              </p>
            </section>
          </Card>

          <section aria-label="Installed mods" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold">Installed</h2>
              <Button onClick={openCommands}>Mod commands (Ctrl+K)</Button>
            </div>
            {view.mods.length ? (
              <ul className="flex flex-col gap-3">{view.mods.map(row)}</ul>
            ) : (
              <p className="text-muted">No mods yet. Try an example below.</p>
            )}
          </section>

          <section aria-label="Ready to install" className="flex flex-col gap-3">
            <h2 className="text-xl font-semibold">Ready to install</h2>
            <p className="text-sm text-muted">
              Put a mod folder in <code className="wrap-anywhere">{view.folder}</code> or choose
              one. The format is described in docs/mods.md, which a coding bot can follow.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void refresh()}>
                Check the folder again
              </Button>
              <Button disabled={busy} onClick={() => void pickFolder()}>
                Choose a mod folder
              </Button>
            </div>
            {drafts.length > 0 && <ul className="flex flex-col gap-3">{drafts.map(draft)}</ul>}
          </section>
        </>
      )}
    </section>
  )
}
