import { useModPackageText, type ModPackageText } from '../i18n/screens/mod-packages'
import { useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useModHost } from '../mods/mod-host-context'
import {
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
  type ModsView
} from '../mods/mod-packages'
import { ThemeSummary } from '../mods/theme-design'
import { readTheme, type ThemeV2 } from '../mods/theme-profile'

/** The service writes these sentences for people and bots; anything else gets a plain fallback. */
function reason(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string' ? detail : 'That did not work. Check the list and try again.'
}

function uses(manifest: ModManifest, t: ModPackageText): string {
  const parts = [
    ...manifest.slots.map((slot) => t(`slot_${slot.slot}`)),
    ...manifest.commands.map((command) => t('command', { name: command.name })),
    ...(manifest.theme ? [t('themeUse')] : [])
  ]
  return parts.length ? t('adds', { parts: parts.join(', ') }) : t('background')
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
  const t = useModPackageText()
  const [chosen, setChosen] = useState<Capability[]>(
    mod.enabled ? mod.granted : manifest.capabilities
  )
  return (
    <section
      aria-label={t('permissionAria', { name: manifest.name })}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-4"
    >
      <h4 className="font-semibold">
        {t('permitHeading', { name: manifest.name, version: manifest.version })}
      </h4>
      {manifest.capabilities.length ? (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-2">{t('asks')}</legend>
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
              {t(`cap_${capability}`)}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm">{t('noStudyAccess')}</p>
      )}
      <p className="text-sm text-muted">{t('permissionDetail')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
          variant="primary"
          disabled={busy}
          onClick={() => onAllow(chosen)}
        >
          {t('allow')}
        </Button>
        <Button
          className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
          disabled={busy}
          onClick={onCancel}
        >
          {t('cancel')}
        </Button>
      </div>
    </section>
  )
}

type ThemeProposal = { nonce: string; digest: string; theme: ThemeV2 }

/** Goes through the same proposal and undo history as Experience mods in Settings. */
function ThemeChoice({ manifest }: { manifest: ModManifest }): React.JSX.Element | null {
  const t = useModPackageText()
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
            <Button
              className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
              variant="primary"
              disabled={busy}
              onClick={() => void settle(true)}
            >
              {t('themeConfirm')}
            </Button>
            <Button
              className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
              disabled={busy}
              onClick={() => void settle(false)}
            >
              {t('themeKeep')}
            </Button>
          </div>
        </>
      ) : (
        <Button
          className="self-start max-w-full whitespace-normal [overflow-wrap:anywhere]"
          disabled={busy}
          onClick={() => void preview()}
        >
          {t('themePreview')}
        </Button>
      )}
      {note && (
        <p role="status" className="text-sm text-muted">
          {note === 'Theme saved. To go back, use Undo under Experience mods in Settings.'
            ? t('themeSaved')
            : note === 'That did not work. Check the list and try again.'
              ? t('failed')
              : note}
        </p>
      )}
    </div>
  )
}

export function ModsScreen(): React.JSX.Element {
  const t = useModPackageText()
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
      ? t('damaged')
      : manifest?.entry
        ? mod.enabled
          ? view?.safe_mode
            ? t('paused')
            : stopped
              ? t('stopped')
              : t('on')
          : t('off')
        : t('themeOnly')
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
                  {uses(manifest, t)}
                  {manifest.author && t('maker', { author: manifest.author })}
                </p>
                {mod.enabled && (
                  <p className="text-sm text-muted">
                    {t('allowed', {
                      access: mod.granted.length
                        ? mod.granted.map((capability) => t(`cap_${capability}`)).join('; ')
                        : t('noAccess')
                    })}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-danger">{t('damagedDetail')}</p>
            )}
            {mod.last_error && (
              <p className="text-sm text-danger wrap-anywhere">
                {t('lastError', { error: mod.last_error })}
              </p>
            )}
            {manifest && <ThemeChoice key={mod.digest} manifest={manifest} />}
            {mod.previous_version && manifest?.capabilities.includes('storage') && (
              <p className="text-sm text-muted">
                {t('versionData', { previous: mod.previous_version, current: manifest.version })}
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
                <p className="text-sm">{t('removeWarning', { name })}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void run(() => removeMod(mod.id)).then((next) => next && setRemoving(null))
                    }
                  >
                    {t('removeNamed', { name })}
                  </Button>
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    disabled={busy}
                    onClick={() => setRemoving(null)}
                  >
                    {t('keep')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {manifest?.entry && !mod.enabled && (
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    disabled={busy}
                    onClick={() => setAsking(mod.id)}
                  >
                    {t('turnOn')}
                  </Button>
                )}
                {mod.enabled && (
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    disabled={busy}
                    onClick={() => void run(() => disableMod(mod.id))}
                  >
                    {t('turnOff')}
                  </Button>
                )}
                {stopped && mod.enabled && !view?.safe_mode && (
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    onClick={() => restart(mod.id)}
                  >
                    {t('restart')}
                  </Button>
                )}
                {mod.enabled && !!manifest?.capabilities.length && (
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    disabled={busy}
                    onClick={() => setAsking(mod.id)}
                  >
                    {t('changePermissions')}
                  </Button>
                )}
                {mod.previous_version && (
                  <Button
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    disabled={busy}
                    onClick={() => void run(() => rollbackMod(mod.id))}
                  >
                    {t('rollback', { version: mod.previous_version })}
                  </Button>
                )}
                <Button
                  className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setRemoving(mod.id)}
                >
                  {t('remove')}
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
                {entry.manifest?.version}{' '}
                {entry.source === 'example' ? t('example') : t('yourFolder')}
              </span>
            </h3>
            {entry.manifest ? (
              <p className="text-sm text-muted">
                {entry.manifest.description} {uses(entry.manifest, t)}
              </p>
            ) : (
              <p className="text-sm text-danger wrap-anywhere">
                {t('cannotInstall', { error: entry.error ?? '' })}
              </p>
            )}
          </div>
          {entry.manifest && (
            <Button
              className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
              disabled={busy}
              aria-label={t(entry.status === 'update' ? 'updateNamed' : 'installNamed', {
                name: entry.manifest.name
              })}
              onClick={() => void install({ source: entry.source, id: entry.id })}
            >
              {t(entry.status === 'update' ? 'update' : 'install')}
            </Button>
          )}
        </section>
      </Card>
    </li>
  )

  const drafts = view?.drafts.filter((entry) => entry.status !== 'installed') ?? []
  return (
    <section className="flex min-w-0 max-w-3xl flex-col gap-6 [overflow-wrap:anywhere]">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{t('heading')}</h1>
        <p className="mt-1 text-muted">{t('description')}</p>
      </header>
      {(problem ?? loadError) && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {(problem ?? loadError) === 'That did not work. Check the list and try again.'
            ? t('failed')
            : (problem ?? loadError) === 'The mods list could not be read.'
              ? t('loadFailed')
              : (problem ?? loadError)}
        </div>
      )}
      {!view && !loadError && <p role="status">{t('loading')}</p>}
      {!view && loadError && (
        <Button
          className="self-start max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={() => void refresh()}
        >
          {t('retry')}
        </Button>
      )}
      {view?.state_unreadable && (
        <p role="alert" className="text-sm text-danger">
          {t('unreadable')}
        </p>
      )}
      {view && (
        <>
          <Card>
            <section aria-label={t('safeMode')} className="flex flex-col gap-2">
              <label className="flex items-start gap-3 font-semibold [overflow-wrap:anywhere]">
                <input
                  type="checkbox"
                  checked={view.safe_mode}
                  disabled={busy || view.safe_mode_forced}
                  onChange={(event) => {
                    const on = event.target.checked
                    void run(() => setModsSafeMode(on))
                  }}
                />
                {t('safeLabel')}
              </label>
              <p className="text-sm text-muted">
                {view.safe_mode_forced ? t('forcedSafe') : t('safeDetail')}
              </p>
            </section>
          </Card>

          <section aria-label={t('installedMods')} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold">{t('installed')}</h2>
              <Button
                className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                onClick={openCommands}
              >
                {t('commands')}
              </Button>
            </div>
            {view.mods.length ? (
              <ul className="flex flex-col gap-3">{view.mods.map(row)}</ul>
            ) : (
              <p className="text-muted">{t('noMods')}</p>
            )}
          </section>

          <section aria-label={t('ready')} className="flex flex-col gap-3">
            <h2 className="text-xl font-semibold">{t('ready')}</h2>
            <p className="text-sm text-muted">
              {t('folderPrefix')}
              <code className="wrap-anywhere">{view.folder}</code>
              {t('folderSuffix')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                disabled={busy}
                onClick={() => void refresh()}
              >
                {t('checkFolder')}
              </Button>
              <Button
                className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                disabled={busy}
                onClick={() => void pickFolder()}
              >
                {t('chooseFolder')}
              </Button>
            </div>
            {drafts.length > 0 && <ul className="flex flex-col gap-3">{drafts.map(draft)}</ul>}
          </section>
        </>
      )}
    </section>
  )
}
