import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { digestLoadedEdition } from '../reader/checked-source'

type Compilation = {
  month: string
  timezone: 'Asia/Kolkata'
  total: number
  urls_withheld: number
  markdown: string
  digest: string
  filename: string
  vault_available: boolean
  save_token: string | null
  expires_at: string | null
}
const path = '/current-affairs/monthly/compilation'

export function MonthlyCompilation({ month }: { month: string }): React.JSX.Element {
  const [preview, setPreview] = useState<Compilation | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const lock = useRef(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  async function run(
    action: (live: () => boolean) => Promise<void>,
    attemptedFilename?: string
  ): Promise<void> {
    if (lock.current) return
    lock.current = true
    const id = ++generation.current
    const live = (): boolean => generation.current === id
    setBusy(true)
    setMessage('')
    setError(false)
    setConfirmed(false)
    try {
      await action(live)
    } catch {
      if (live()) {
        setError(true)
        setPreview(null)
        setMessage(
          attemptedFilename
            ? `Save could not be confirmed. The outcome may be uncertain: inspect ${attemptedFilename} in your selected local vault before previewing again. No existing vault file is replaced.`
            : 'Could not verify this complete month. Preview again or use paged review.'
        )
      }
    } finally {
      lock.current = false
      if (live()) setBusy(false)
    }
  }
  function load(): void {
    setPreview(null)
    void run(async (live) => {
      const result = await api<Compilation>('GET', `${path}?month=${encodeURIComponent(month)}`)
      if (!live()) return
      if (
        result.month !== month ||
        result.timezone !== 'Asia/Kolkata' ||
        !Number.isSafeInteger(result.total) ||
        result.total < 0 ||
        result.total > 1000 ||
        !Number.isSafeInteger(result.urls_withheld) ||
        result.urls_withheld < 0 ||
        result.urls_withheld > result.total ||
        typeof result.markdown !== 'string' ||
        !result.markdown ||
        !/^[a-f0-9]{64}$/.test(result.digest) ||
        result.filename !== `JARVIS Monthly CA ${month} ${result.digest.slice(0, 16)}.md` ||
        typeof result.vault_available !== 'boolean' ||
        (result.vault_available
          ? !/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(result.save_token ?? '') ||
            typeof result.expires_at !== 'string' ||
            !Number.isFinite(Date.parse(result.expires_at))
          : result.save_token !== null || result.expires_at !== null)
      )
        throw Error('Invalid month receipt')
      const bytes = new TextEncoder().encode(result.markdown)
      if (bytes.length > 1024 * 1024 || (await digestLoadedEdition(bytes)) !== result.digest)
        throw Error('Compilation digest mismatch')
      if (live()) setPreview(result)
    })
  }
  function save(): void {
    if (!confirmed || !preview?.vault_available || !preview.save_token) return
    const selected = preview
    void run(async (live) => {
      const receipt = await api<{
        filename: string
        digest: string
        cleanup_warning?: string | null
      }>('POST', path, {
        month,
        digest: selected.digest,
        save_token: selected.save_token,
        confirmed: true
      })
      if (!live()) return
      if (receipt.filename !== selected.filename || receipt.digest !== selected.digest)
        throw Error('Wrong save receipt')
      setPreview({ ...selected, vault_available: false, save_token: null, expires_at: null })
      setMessage(
        `Saved new local file: ${receipt.filename}.${receipt.cleanup_warning ? ' Check the local vault for a possible staging-file cleanup warning.' : ''}`
      )
    }, selected.filename)
  }
  return (
    <section
      aria-label="Complete monthly metadata compilation"
      className="mt-5 space-y-3 border-t border-line pt-4 min-w-0"
    >
      <h3 className="font-semibold">Compile all saved headlines for {month}</h3>
      <p className="text-sm text-muted">
        A complete snapshot of this locally saved month, not complete news coverage or verified
        facts. Private notes and source excerpts are excluded. Preview before copying or saving a
        new Markdown file.
      </p>
      <Button
        type="button"
        disabled={busy || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month)}
        onClick={load}
      >
        Preview complete month
      </Button>
      {preview && (
        <div className="space-y-3 min-w-0">
          <p className="text-sm">
            All {preview.total} currently saved entries included · IST publication month.
            {preview.urls_withheld > 0 &&
              ` ${preview.urls_withheld} source URL(s) withheld for safety; those headlines are included without links.`}
          </p>
          <label className="block text-sm font-medium">
            Complete month Markdown preview
            <textarea
              readOnly
              rows={10}
              className="mt-1 block w-full rounded border border-line bg-app-bg p-2 font-mono text-xs"
              value={preview.markdown}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                const selected = generation.current
                void Promise.resolve()
                  .then(() => navigator.clipboard.writeText(preview.markdown))
                  .then(() => {
                    if (generation.current === selected) {
                      setError(false)
                      setMessage('Copied complete metadata snapshot to local clipboard.')
                    }
                  })
                  .catch(() => {
                    if (generation.current === selected) {
                      setError(true)
                      setMessage(
                        'Clipboard unavailable. Select the preview text to copy it manually.'
                      )
                    }
                  })
              }}
            >
              Copy complete month
            </Button>
          </div>
          {preview.vault_available ? (
            <>
              <p className="text-sm [overflow-wrap:anywhere]">
                New file in selected local vault: {preview.filename}. No existing file will be
                overwritten. Preview capability expires after five minutes.
              </p>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I reviewed this exact complete-month snapshot and want to create a new local vault
                file.
              </label>
              <Button type="button" disabled={!confirmed || busy} onClick={save}>
                Confirm save complete month
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted">
              No live vault-save capability. Select an existing vault in Settings and preview again
              to save; local copy remains available.
            </p>
          )}
        </div>
      )}
      {busy && (
        <p role="status" className="text-sm">
          Checking complete local month…
        </p>
      )}
      {message && (
        <p role={error ? 'alert' : 'status'} className="text-sm [overflow-wrap:anywhere]">
          {message}
        </p>
      )}
    </section>
  )
}
