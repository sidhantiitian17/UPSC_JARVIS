import { useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { PhoneRevisionExportRequest, PhoneRevisionExportResult } from '@jarvis/shared'
import type {} from '@jarvis/shared/src/ipc-ext/phone-pack'

const PATH = '/review/phone-export'
type Ref = PhoneRevisionExportRequest['cards'][number]
type Candidate = Ref & { label: string; due: string }
type Inventory = {
  format: 'anki-tsv'
  scanned: number
  skipped_unexposed: number
  skipped_unsafe: number
  omitted_eligible_queue: number
  items: Candidate[]
}
type Row = Ref & { note_id: string; front: string; back: string; due: string; source: string }
type Preview = {
  format: 'anki-tsv'
  preview_digest: string
  file_sha256: string
  byte_count: number
  rows: Row[]
}
const digest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const safe = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && Array.from(v).length <= max
const ref = (v: Ref): boolean => !!v && safe(v.card_id) && v.card_id > 0 && digest(v.revision)
const validInventory = (v: Inventory): boolean =>
  !!v &&
  v.format === 'anki-tsv' &&
  safe(v.scanned) &&
  v.scanned <= 100 &&
  safe(v.skipped_unexposed) &&
  safe(v.skipped_unsafe) &&
  safe(v.omitted_eligible_queue) &&
  Array.isArray(v.items) &&
  v.items.length + v.skipped_unexposed + v.skipped_unsafe === v.scanned &&
  new Set(v.items.map((x) => x.card_id)).size === v.items.length &&
  v.items.every((x) => ref(x) && text(x.label, 200) && text(x.due, 40))
function validPreview(v: Preview, cards: Ref[], inventory: Inventory): boolean {
  return (
    !!v &&
    v.format === 'anki-tsv' &&
    digest(v.preview_digest) &&
    digest(v.file_sha256) &&
    safe(v.byte_count) &&
    v.byte_count > 0 &&
    v.byte_count <= 2 * 1024 * 1024 &&
    Array.isArray(v.rows) &&
    v.rows.length === cards.length &&
    new Set(v.rows.map((r) => r.note_id)).size === v.rows.length &&
    v.rows.every(
      (r, i) =>
        ref(r) &&
        r.card_id === cards[i].card_id &&
        r.revision === cards[i].revision &&
        /^jarvis-[0-9a-f]{64}$/.test(r.note_id) &&
        text(r.front, 24100) &&
        text(r.back, 2000) &&
        text(r.source, 160) &&
        r.due === inventory.items.find((x) => x.card_id === r.card_id)?.due
    )
  )
}
async function exactBytes(preview: Preview, cards: Ref[]): Promise<boolean> {
  // Match the sidecar's fixed UTF-8 TSV grammar, including quoted embedded newlines.
  const header =
    '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n'
  const fields = preview.rows
    .map(
      (row) =>
        [row.note_id, row.front, row.back, row.due, row.source]
          .map((value) => '"' + value.replaceAll('"', '""') + '"')
          .join('\t') + '\n'
    )
    .join('')
  const encode = (value: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(value)
  const hash = async (value: Uint8Array<ArrayBuffer>): Promise<string> =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
  const bytes = encode(header + fields)
  if (bytes.length !== preview.byte_count || (await hash(bytes)) !== preview.file_sha256)
    return false
  // Explicit field order matches Python's sorted JSON keys; all ref values are ASCII.
  const canonical = JSON.stringify([
    'anki-tsv',
    cards.map((card) => ({ card_id: card.card_id, revision: card.revision })),
    preview.file_sha256
  ])
  return (await hash(encode(canonical))) === preview.preview_digest
}
export function PhoneRevisionExportPanel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [selected, setSelected] = useState<Ref[]>([])
  const [permission, setPermission] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PhoneRevisionExportResult | null>(null)
  const [savedAs, setSavedAs] = useState<'TSV' | 'Anki deck'>('TSV')
  const lock = useRef(false)
  function clear(): void {
    setPreview(null)
    setApproved(false)
    setResult(null)
  }
  async function run(fn: () => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch {
      setError('Could not verify this private export. Refresh the selection before trying again.')
      clear()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function load(): void {
    clear()
    setSelected([])
    setPermission(false)
    setInventory(null)
    void run(async () => {
      const value = await api<Inventory>('GET', PATH + '/eligible')
      if (!validInventory(value)) throw Error('Invalid inventory')
      setInventory(value)
    })
  }
  function prepare(): void {
    if (!inventory || !permission || !selected.length) return
    clear()
    void run(async () => {
      const value = await api<Preview>('POST', PATH + '/preview', {
        cards: selected,
        private_use: true
      })
      if (!validPreview(value, selected, inventory) || !(await exactBytes(value, selected)))
        throw Error('Invalid preview')
      setPreview(value)
    })
  }
  function save(as: 'TSV' | 'Anki deck'): void {
    if (
      !preview ||
      !approved ||
      !permission ||
      !inventory ||
      !validPreview(preview, selected, inventory)
    )
      return
    void run(async () => {
      const request = { cards: selected, preview_digest: preview.preview_digest }
      const outcome: PhoneRevisionExportResult =
        as === 'TSV'
          ? await window.jarvis.exportPhoneRevision(request)
          : ((await window.jarvis.ext?.['phone-pack']?.save(request)) ?? { kind: 'unavailable' })
      setSavedAs(as)
      setResult(outcome)
      setApproved(false)
      if (outcome.kind === 'stale') {
        setPreview(null)
        setError('Selected cards changed. Refresh and review a new export; no file was saved.')
      } else if (outcome.kind === 'error') {
        setError(
          'Could not confirm the export. Check the chosen folder before retrying; no overwrite is attempted.'
        )
      }
    })
  }
  return (
    <Card role="region" aria-label="Private phone revision export" className="space-y-3 min-w-0">
      <h2 className="text-xl font-semibold">Phone revision export</h2>
      <p className="text-sm text-muted">
        A private Anki deck (.apkg) or a plain text file (TSV) for your phone. Only due cards whose
        exact current answer was already exposed locally are eligible. Export never reveals a new
        answer, changes review history or schedules any card.
      </p>
      {!open ? (
        <Button
          onClick={() => {
            setOpen(true)
            load()
          }}
        >
          Open phone revision export
        </Button>
      ) : (
        <>
          {busy && <p role="status">Checking private export…</p>}
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          <Button disabled={busy} onClick={load}>
            Refresh eligible phone cards
          </Button>
          {inventory && (
            <>
              <p className="text-sm">
                {inventory.items.length} eligible in {inventory.scanned} checked ·{' '}
                {inventory.skipped_unexposed} unexposed · {inventory.skipped_unsafe} unsafe or
                unsupported · {inventory.omitted_eligible_queue} beyond first 100 queue entries.
              </p>
              <p className="text-xs text-muted">
                If a card is unexposed, use its separate explicit local answer preview if you
                choose; that exposure means the generation is no longer a clean first-response
                measurement. Do not assume future Anki reviews sync back.
              </p>
              <div className="max-h-56 overflow-y-auto space-y-2">
                {inventory.items.map((item) => (
                  <label key={item.card_id} className="flex gap-2 text-sm [overflow-wrap:anywhere]">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={selected.some((x) => x.card_id === item.card_id)}
                      onChange={(e) => {
                        clear()
                        setPermission(false)
                        setSelected((prior) =>
                          e.target.checked
                            ? [...prior, { card_id: item.card_id, revision: item.revision }]
                            : prior.filter((x) => x.card_id !== item.card_id)
                        )
                      }}
                    />
                    <span>
                      {item.label} · due {item.due} · card {item.card_id}
                    </span>
                  </label>
                ))}
              </div>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={permission}
                  disabled={busy || !selected.length}
                  onChange={(e) => {
                    clear()
                    setPermission(e.target.checked)
                  }}
                />
                I confirm my private use of the selected card text and answers.
              </label>
              <Button disabled={busy || !selected.length || !permission} onClick={prepare}>
                Preview selected phone cards
              </Button>
            </>
          )}
          {preview && (
            <section
              className="rounded border border-line p-3 space-y-2"
              aria-label="Exact phone export preview"
            >
              <h3 className="font-semibold">Review exact private export</h3>
              <p className="text-sm">
                {preview.rows.length} notes · {preview.byte_count} UTF-8 bytes. No source files,
                media, URL or scheduling payload.
              </p>
              <p className="text-xs break-all">File SHA-256: {preview.file_sha256}</p>
              <ol className="max-h-80 overflow-auto space-y-3">
                {preview.rows.map((row) => (
                  <li
                    key={row.note_id}
                    className="border-b border-line pb-2 space-y-1 [overflow-wrap:anywhere]"
                  >
                    <p className="text-xs break-all">Note ID: {row.note_id}</p>
                    <p className="whitespace-pre-wrap text-sm">{row.front}</p>
                    <p className="text-sm font-medium">Answer: {row.back}</p>
                    <p className="text-xs text-muted">
                      Due at export: {row.due} · {row.source}
                    </p>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted">
                The Anki deck needs no setup: open it on your phone, and importing a newer deck
                later updates the same cards. For the TSV, keep HTML off and map the columns
                yourself; a card whose text changed comes in as a new note. Imported cards have
                Anki&apos;s own scheduling, not JARVIS FSRS. Choose a private folder on this
                computer or a USB drive, not a network drive or a synced folder.
              </p>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                I reviewed this exact private TSV preview and want to choose a new local file. The
                Anki deck holds the same cards.
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={!approved || busy}
                  onClick={() => save('Anki deck')}
                >
                  Save Anki deck
                </Button>
                <Button disabled={!approved || busy} onClick={() => save('TSV')}>
                  Save private revision TSV
                </Button>
              </div>
            </section>
          )}
          {result && result.kind !== 'error' && result.kind !== 'stale' && (
            <p role="status" className="text-sm break-all">
              {result.kind === 'saved'
                ? `Saved private ${savedAs}: ${result.path}`
                : result.kind === 'exists'
                  ? 'The chosen file already exists. Choose another filename.'
                  : result.kind === 'cancelled'
                    ? 'Export cancelled.'
                    : result.kind === 'invalid'
                      ? 'This place cannot be used. Choose a folder on this computer or a USB drive, not a network drive.'
                      : 'Export not completed: ' + result.kind + '.'}
            </p>
          )}
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() => {
              clear()
              setOpen(false)
              setSelected([])
              setInventory(null)
              setPermission(false)
            }}
          >
            Close phone revision export
          </Button>
        </>
      )}
    </Card>
  )
}
