import { useRef, useState } from 'react'
import {
  ApiError,
  previewVaultDashboard,
  saveVaultDashboard,
  type VaultDashboard
} from '../api/client'
import { Button } from '../components/ui/button'
import { VaultNotes } from './vault-notes'

export function VaultDashboardCard({ configured }: { configured: boolean }): React.JSX.Element {
  const [preview, setPreview] = useState<VaultDashboard | null>(null)
  const [pending, setPending] = useState(false)
  const locked = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ filename: string; cleanup_warning?: string | null } | null>(
    null
  )

  async function operate(work: () => Promise<void>): Promise<void> {
    if (!configured || locked.current) return
    locked.current = true
    setPending(true)
    setError(null)
    setSaved(null)
    try {
      await work()
    } catch (cause) {
      const detail =
        cause instanceof ApiError && cause.status === 409
          ? (cause.body as { detail?: unknown } | null)?.detail
          : null
      setError(
        typeof detail === 'string'
          ? detail
          : 'Could not confirm the dashboard action. Preview again.'
      )
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  function open(): Promise<void> {
    return operate(async () => {
      setPreview(null)
      setPreview(await previewVaultDashboard())
    })
  }

  function save(): Promise<void> {
    if (!preview) return Promise.resolve()
    return operate(async () => {
      setPreview(null)
      const receipt = await saveVaultDashboard(preview.revision)
      setSaved(receipt)
    })
  }

  return (
    <>
      <VaultNotes configured={configured} />
      <section aria-label="Vault dashboard" className="border-t border-line pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-lg">
            <h3 className="font-semibold">Vault dashboard</h3>
            <p className="mt-1 text-sm text-muted">
              Save a snapshot of verified study, due reviews and your streak as plain Markdown.
              Choose a vault folder first. The file is unencrypted, can sync if your vault syncs,
              and stays there if you delete study data in JARVIS.
            </p>
          </div>
          <Button disabled={!configured || pending} onClick={open}>
            Preview dashboard
          </Button>
        </div>
        {preview && (
          <div className="mt-4 border-l-2 border-accent bg-surface-2 p-3">
            <p className="text-sm text-muted">New file in your vault</p>
            <p className="break-all text-sm font-medium">{preview.filename}</p>
            <pre className="my-3 whitespace-pre-wrap break-words text-sm">{preview.markdown}</pre>
            <Button variant="primary" disabled={pending} onClick={save}>
              Save dashboard to vault
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="mt-3 break-all text-sm">
            Saved to your vault: {saved.filename}
            {saved.cleanup_warning && <span className="block">{saved.cleanup_warning}</span>}
          </p>
        )}
      </section>
    </>
  )
}
