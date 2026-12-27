import { useLocale } from '../i18n/locale-context'
import { MAINS_ARCHIVE_MESSAGES, type MainsArchiveMessageKey } from '../i18n/screens/mains-archive'
import { screenText } from '../i18n/screens/types'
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
  const { locale } = useLocale()
  const m = (key: MainsArchiveMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_ARCHIVE_MESSAGES, locale, key, vars)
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
  const [message, setMessage] = useState<MainsArchiveMessageKey | ''>('')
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
        setMessage('associationError')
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
      aria-label={m('associationRegion')}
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
          {m('associationManage')}
        </Button>
      ) : (
        <>
          <h4 className="font-medium">{m('associationHeading')}</h4>
          <p className="text-sm text-muted">{m('associationIntro')}</p>
          {saved?.document_id && (
            <p className="text-sm break-words">
              {m('associationSavedDocument', {
                id: saved.document_id,
                title:
                  docs.find((d) => d.id === saved.document_id)?.title ?? m('associationUnavailable')
              })}
            </p>
          )}
          {saved?.status === 'unbound' && <p className="text-sm">{m('associationNone')}</p>}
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
                {m('associationRecheck')}
              </Button>
              {checkedSaved?.status === 'pending-check' && (
                <p className="text-sm">{m('associationChanged')}</p>
              )}
              {checkedSaved && checked(checkedSaved, slot) && (
                <>
                  <p className="text-sm">
                    {checkedSaved.status === 'historical-match'
                      ? m('associationRecheckedMatch')
                      : m('associationRecheckedUnverified')}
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
                    {m('associationReader')}
                  </Button>
                  <p className="text-xs text-muted">{m('associationReaderNote')}</p>
                </>
              )}
              {remove ? (
                <>
                  <p className="text-sm">{m('associationRemoveQuestion')}</p>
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
                    {m('associationConfirmRemove')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setRemove(false)}
                  >
                    {m('associationKeep')}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setRemove(true)}
                >
                  {m('associationRemove')}
                </Button>
              )}
            </>
          )}
          <label className="block text-sm">
            {m('associationDocument')}
            <select
              aria-label={m('associationDocument')}
              className="mt-1 block w-full rounded border border-line bg-surface p-2"
              value={doc}
              disabled={busy}
              onChange={(e) => {
                setDoc(Number(e.target.value))
                reset()
                setAuthorized(false)
              }}
            >
              <option value={0}>{m('associationChoose')}</option>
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
            {m('associationPermission')}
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
            {m('associationPreview')}
          </Button>
          {preview && (
            <>
              <p className="text-sm">
                {preview.status === 'historical-match'
                  ? m('associationPreviewMatch')
                  : m('associationPreviewUnverified')}
              </p>
              <code className="block break-all text-xs">{preview.document_sha256}</code>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirm}
                  onChange={(event) => setConfirm(event.target.checked)}
                />
                {m('associationConsent')}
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
                      setMessage('associationSaved')
                    }
                  })
                }}
              >
                {m('associationSave')}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => void run(refresh)}
          >
            {m('associationRefresh')}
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
            {m('associationClose')}
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="text-sm">
          {m(message)}
        </p>
      )}
    </section>
  )
}
