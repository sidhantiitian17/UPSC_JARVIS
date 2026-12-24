import { useEffect, useRef, useState } from 'react'
import { api, listDocuments, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import type { ArchiveSlot } from './mains-archive-index'

const PATH = '/mains/archive/association'
type Status = {
  year: number
  slot: string
  choice: string
  status: 'unbound' | 'pending-check' | 'historical-match' | 'owner-unverified'
  revision: string
  document_id: number | null
  document_sha256: string | null
}
const sha = /^[a-f0-9]{64}$/
function valid(value: Status, slot: ArchiveSlot): boolean {
  return (
    !!value &&
    value.year === slot.year &&
    value.slot === slot.slot &&
    value.choice === slot.choice &&
    typeof value.revision === 'string' &&
    sha.test(value.revision) &&
    (value.status === 'unbound'
      ? value.document_id === null && value.document_sha256 === null
      : ['pending-check', 'historical-match', 'owner-unverified'].includes(value.status) &&
        Number.isSafeInteger(value.document_id) &&
        (value.document_id ?? 0) > 0 &&
        typeof value.document_sha256 === 'string' &&
        sha.test(value.document_sha256))
  )
}
function checked(value: Status, slot: ArchiveSlot): boolean {
  return (
    valid(value, slot) &&
    (slot.source?.digest
      ? value.status === 'historical-match' && value.document_sha256 === slot.source.digest
      : value.status === 'owner-unverified')
  )
}
export function PaperAssociation({ slot }: { slot: ArchiveSlot }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [saved, setSaved] = useState<Status | null>(null)
  const [doc, setDoc] = useState(0)
  const [authorized, setAuthorized] = useState(false)
  const [preview, setPreview] = useState<Status | null>(null)
  const [checkedSaved, setCheckedSaved] = useState<Status | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  const { requestReader } = useGate()
  const paper = { year: slot.year, slot: slot.slot, choice: slot.choice }
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const reset = (): void => {
    setPreview(null)
    setConfirm(false)
    setCheckedSaved(null)
    setRemove(false)
  }
  const run = async (work: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++generation.current
    const alive = (): boolean => generation.current === id
    setBusy(true)
    setMessage('')
    try {
      await work(alive)
    } catch {
      if (alive()) {
        reset()
        setMessage(
          'Could not verify or change this association. Refresh and review the exact paper and Library edition again.'
        )
      }
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  const refresh = async (alive: () => boolean): Promise<void> => {
    const [status, documents] = await Promise.all([
      api<Status>('POST', PATH + '/status', paper),
      listDocuments()
    ])
    if (!valid(status, slot) || !['unbound', 'pending-check'].includes(status.status))
      throw Error('Invalid association state')
    if (alive()) {
      setSaved(status)
      setDocs(documents)
      reset()
    }
  }
  const canSave = preview !== null && authorized && confirm && !busy
  return (
    <section
      aria-label="Saved Library paper association"
      className="rounded border border-line p-3 space-y-2"
    >
      {!open ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setOpen(true)
            void run(refresh)
          }}
        >
          Manage saved Library association
        </Button>
      ) : (
        <>
          <h4 className="font-medium">Saved local paper label</h4>
          <p className="text-sm text-muted">
            Choose an already imported, authorized Library PDF. Only this paper slot and exact local
            file identity are saved, not a copy. Historical matching is a byte comparison, not
            independent official-source validation.
          </p>
          {saved?.document_id && (
            <p className="text-sm break-words">
              Saved Library document {saved.document_id} ·{' '}
              {docs.find((d) => d.id === saved.document_id)?.title ?? 'Unavailable title'} · needs
              current check
            </p>
          )}
          {saved?.status === 'unbound' && <p className="text-sm">No saved local association.</p>}
          {saved?.document_id && (
            <>
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  reset()
                  void run(async (alive) => {
                    const result = await api<Status>('POST', PATH + '/recheck', {
                      ...paper,
                      expected_revision: saved.revision,
                      confirmed: true
                    })
                    if (
                      !valid(result, slot) ||
                      result.revision !== saved.revision ||
                      result.document_id !== saved.document_id ||
                      result.document_sha256 !== saved.document_sha256 ||
                      (!checked(result, slot) && result.status !== 'pending-check')
                    )
                      throw Error('Recheck mismatch')
                    if (alive()) setCheckedSaved(result)
                  })
                }}
              >
                Recheck saved Library PDF
              </Button>
              {checkedSaved?.status === 'pending-check' && (
                <p className="text-sm">
                  Saved file is changed, unavailable or not an exact current association. No current
                  match.
                </p>
              )}
              {checkedSaved && checked(checkedSaved, slot) && (
                <>
                  <p className="text-sm">
                    {checkedSaved.status === 'historical-match'
                      ? 'Historical byte pin matched at this check; not authenticated as official.'
                      : 'Owner-attested local bytes checked; historical edition unverified.'}
                  </p>
                  <code className="block break-all text-xs">{checkedSaved.document_sha256}</code>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      if (checkedSaved.document_id)
                        requestReader({ documentId: checkedSaved.document_id, page: 1 })
                    }}
                  >
                    Open ordinary Library reader
                  </Button>
                  <p className="text-xs text-muted">
                    Ordinary Library reading is separate from the archive match observation.
                  </p>
                </>
              )}
              {remove ? (
                <>
                  <p className="text-sm">Remove the saved association only, not the PDF?</p>
                  <Button
                    type="button"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void run(async (alive) => {
                        await api('DELETE', PATH, {
                          ...paper,
                          expected_revision: saved.revision,
                          confirmed: true
                        })
                        if (alive()) await refresh(alive)
                      })
                    }
                  >
                    Confirm remove paper association
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setRemove(false)}
                  >
                    Keep association
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setRemove(true)}
                >
                  Remove saved association
                </Button>
              )}
            </>
          )}
          <label className="block text-sm">
            Already imported Library PDF
            <select
              aria-label="Already imported Library PDF"
              className="mt-1 block w-full rounded border border-line bg-surface p-2"
              value={doc}
              disabled={busy}
              onChange={(e) => {
                setDoc(Number(e.target.value))
                reset()
                setAuthorized(false)
              }}
            >
              <option value={0}>Choose from Library</option>
              {docs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy || !doc}
              checked={authorized}
              onChange={(e) => {
                setAuthorized(e.target.checked)
                reset()
              }}
            />
            I may use this selected PDF privately and associate it with this exact paper.
          </label>
          <Button
            type="button"
            disabled={busy || !authorized || !doc || !saved}
            onClick={() => {
              reset()
              void run(async (alive) => {
                const result = await api<Status>('POST', PATH + '/preview', {
                  ...paper,
                  document_id: doc
                })
                if (
                  !checked(result, slot) ||
                  result.document_id !== doc ||
                  result.revision !== saved?.revision
                )
                  throw Error('Preview mismatch')
                if (alive()) setPreview(result)
              })
            }}
          >
            Preview exact paper association
          </Button>
          {preview && (
            <>
              <p className="text-sm">
                {preview.status === 'historical-match'
                  ? 'Selected Library bytes match historical digest; not independently authenticated.'
                  : 'Selected local byte identity verified; no historical pin, edition unverified.'}
              </p>
              <code className="block break-all text-xs">{preview.document_sha256}</code>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirm}
                  onChange={(event) => setConfirm(event.target.checked)}
                />
                Save this exact paper-to-Library association.
              </label>
              <Button
                type="button"
                disabled={!canSave}
                onClick={() => {
                  if (!preview || !confirm || !authorized) return
                  void run(async (alive) => {
                    const result = await api<Status>('PUT', PATH, {
                      ...paper,
                      document_id: preview.document_id,
                      document_sha256: preview.document_sha256,
                      expected_revision: preview.revision,
                      confirmed: true
                    })
                    if (
                      !valid(result, slot) ||
                      result.status !== 'pending-check' ||
                      result.revision === preview.revision ||
                      result.document_id !== preview.document_id ||
                      result.document_sha256 !== preview.document_sha256
                    )
                      throw Error('Save mismatch')
                    if (alive()) {
                      setSaved(result)
                      reset()
                      setDoc(0)
                      setAuthorized(false)
                      setMessage(
                        'Saved local paper association. Recheck before claiming a current match.'
                      )
                    }
                  })
                }}
              >
                Save local paper association
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void run(refresh)}
          >
            Refresh saved association
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setOpen(false)
              setDocs([])
              setSaved(null)
              setDoc(0)
              setAuthorized(false)
              reset()
              setMessage('')
            }}
          >
            Close association panel
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
