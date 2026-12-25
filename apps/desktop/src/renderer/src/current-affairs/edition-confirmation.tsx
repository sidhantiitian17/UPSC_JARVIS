import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'

const PATH = '/current-affairs/edition'
const verifiedStatus = 'owner_reconfirmed_current_loaded_edition'
const hex = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  /(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value))
const nodeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(value)

type EditionStatus = components['schemas']['EditionStatus']
export type Headline = components['schemas']['EditionHeadline']
export type EditionTag = { node_id: string; title: string; edition?: EditionStatus }
type Preview = {
  proposal_token: string
  preview_digest: string
  expires_at: string
  headline: Headline
  node_path: { node_id: string; title: string; kind: string }[]
  ontology_generation: string
  roster_sha256: string
  lineage_sha256: string
  approval_revision: string
}

function currentEditionVerified(value: EditionStatus | undefined): boolean {
  return (
    !!value &&
    value.status === verifiedStatus &&
    value.edition_verified === true &&
    value.reason === 'confirmed' &&
    hex(value.approval_revision) &&
    timestamp(value.confirmed_at)
  )
}
function validPreview(value: Preview, headline: Headline, tag: EditionTag): boolean {
  return (
    !!value &&
    hex(value.proposal_token) &&
    hex(value.preview_digest) &&
    timestamp(value.expires_at) &&
    Date.parse(value.expires_at) > Date.now() &&
    hex(value.ontology_generation) &&
    hex(value.roster_sha256) &&
    hex(value.lineage_sha256) &&
    hex(value.approval_revision) &&
    !!value.headline &&
    (['source_id', 'source_name', 'url', 'title', 'published_at', 'provenance'] as const).every(
      (key) => value.headline[key] === headline[key]
    ) &&
    Array.isArray(value.node_path) &&
    value.node_path.length > 0 &&
    value.node_path.length <= 32 &&
    value.node_path.every(
      (node) =>
        !!node &&
        nodeId(node.node_id) &&
        typeof node.title === 'string' &&
        !!node.title.trim() &&
        typeof node.kind === 'string' &&
        !!node.kind.trim()
    ) &&
    new Set(value.node_path.map((node) => node.node_id)).size === value.node_path.length &&
    value.node_path.at(-1)?.node_id === tag.node_id &&
    value.node_path.at(-1)?.title === tag.title &&
    value.node_path.at(-1)?.kind === 'microtheme'
  )
}

export function EditionConfirmation({
  headline,
  tag,
  onRefresh
}: {
  headline: Headline
  tag: EditionTag
  onRefresh: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [mode, setMode] = useState<'preview' | 'revoke' | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [stale, setStale] = useState(false)
  const sequence = useRef(0)
  const active = useRef(false)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  const verified = !stale && currentEditionVerified(tag.edition)
  const revision = tag.edition?.approval_revision
  const ref = { source_id: headline.source_id, url: headline.url, node_id: tag.node_id }
  function clear(): void {
    setPreview(null)
    setMode(null)
    setApproved(false)
  }
  function invalidate(): void {
    clear()
    setStale(true)
    setMessage('Edition or saved link changed. Refresh the study brief before reviewing again.')
    onRefresh()
  }
  async function run(work: (stillCurrent: () => boolean) => Promise<void>): Promise<void> {
    if (active.current || stale) return
    active.current = true
    const seq = ++sequence.current
    const current = (): boolean => sequence.current === seq
    setBusy(true)
    setMessage('')
    try {
      await work(current)
    } catch (error) {
      if (current()) {
        if (error instanceof ApiError && error.status === 409) invalidate()
        else {
          clear()
          setMessage('Could not verify this request. Refresh the study brief before trying again.')
          setStale(true)
          onRefresh()
        }
      }
    } finally {
      active.current = false
      setBusy(false)
    }
  }
  function requestPreview(): void {
    clear()
    void run(async (current) => {
      const found = await api<Preview>('POST', `${PATH}/preview`, ref)
      if (!current()) return
      if (!validPreview(found, headline, tag)) {
        invalidate()
        return
      }
      setPreview(found)
      setMode('preview')
    })
  }
  function confirm(): void {
    if (!approved || !preview || mode !== 'preview') return
    const exact = preview
    if (Date.parse(exact.expires_at) <= Date.now()) {
      invalidate()
      return
    }
    void run(async (current) => {
      const result = await api<EditionStatus>('POST', `${PATH}/confirm`, {
        ...ref,
        proposal_token: exact.proposal_token,
        preview_digest: exact.preview_digest,
        confirm: true
      })
      if (!current()) return
      if (!currentEditionVerified(result) || result.approval_revision === exact.approval_revision) {
        invalidate()
        return
      }
      clear()
      setStale(true)
      onRefresh()
    })
  }
  function revoke(): void {
    if (!approved || mode !== 'revoke' || !hex(revision)) return
    void run(async (current) => {
      const result = await api<EditionStatus>('POST', `${PATH}/revoke`, {
        ...ref,
        expected_approval_revision: revision,
        confirm: true
      })
      if (!current()) return
      if (
        !result ||
        result.status !== 'pending_reconfirmation' ||
        result.edition_verified !== false ||
        result.reason !== 'approval_missing_or_stale' ||
        !hex(result.approval_revision) ||
        result.approval_revision === revision ||
        result.confirmed_at !== null
      ) {
        invalidate()
        return
      }
      clear()
      setStale(true)
      onRefresh()
    })
  }
  const blocked =
    tag.edition?.reason === 'ontology_unavailable' ||
    tag.edition?.reason === 'node_not_current' ||
    tag.edition?.reason === 'source_or_link_changed'
  return (
    <section
      aria-label={`Edition review for ${tag.title}`}
      className="space-y-2 rounded border border-line p-2 text-sm"
    >
      <p className="font-medium">{tag.title}</p>
      {verified ? (
        <p className="text-xs text-muted">
          Owner reconfirmed the current loaded local edition · {tag.edition?.confirmed_at}
        </p>
      ) : (
        <p className="text-xs text-muted">
          Pending edition reconfirmation. Owner-linked stored ID; current ontology edition not
          reverified.
        </p>
      )}
      {blocked && (
        <p className="text-xs text-muted">
          Current source, link or ontology membership is unavailable. Refresh the saved material
          before attempting reconfirmation.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy || stale || blocked || !nodeId(tag.node_id)}
          onClick={requestPreview}
        >
          Preview current edition for {tag.title}
        </Button>
        {hex(revision) && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy || stale}
            onClick={() => {
              clear()
              setMode('revoke')
            }}
          >
            Review revocation for {tag.title}
          </Button>
        )}
      </div>
      {mode === 'preview' && preview && (
        <section
          className="rounded border border-line p-2 space-y-2"
          aria-label={`Exact edition preview for ${tag.title}`}
        >
          <h4 className="font-semibold">Review the current loaded local edition</h4>
          <dl className="break-words space-y-1">
            <dt className="font-medium">Saved source snapshot</dt>
            <dd>
              {preview.headline.source_name} · {preview.headline.title}
            </dd>
            <dd>{preview.headline.url}</dd>
            <dd>
              {preview.headline.published_at} ·{' '}
              {preview.headline.provenance === 'publisher_feed'
                ? 'Live feed'
                : 'Owner-supplied snapshot'}
            </dd>
            <dt className="font-medium">Current local ontology generation</dt>
            <dd className="font-mono break-all text-xs">{preview.ontology_generation}</dd>
            <dt className="font-medium">Roster SHA-256</dt>
            <dd className="font-mono break-all text-xs">{preview.roster_sha256}</dd>
            <dt className="font-medium">Lineage SHA-256</dt>
            <dd className="font-mono break-all text-xs">{preview.lineage_sha256}</dd>
            <dt className="font-medium">Exact proposed local path</dt>
            <dd>
              <ol className="list-decimal pl-5">
                {preview.node_path.map((node) => (
                  <li key={node.node_id}>
                    {node.title} ({node.kind}; {node.node_id})
                  </li>
                ))}
              </ol>
            </dd>
            <dt className="font-medium">Preview expires</dt>
            <dd>{preview.expires_at}</dd>
          </dl>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={approved}
              disabled={busy}
              onChange={(event) => setApproved(event.target.checked)}
            />
            I reviewed this exact saved source and local ontology path
          </label>
          <Button type="button" disabled={busy || !approved} onClick={confirm}>
            Confirm current edition
          </Button>
        </section>
      )}
      {mode === 'revoke' && (
        <section
          className="rounded border border-line p-2 space-y-2"
          aria-label={`Review edition revocation for ${tag.title}`}
        >
          <p>
            Remove the saved edition confirmation for this link only. The stored headline and
            syllabus link remain unchanged.
          </p>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={approved}
              disabled={busy}
              onChange={(event) => setApproved(event.target.checked)}
            />
            I confirm revocation of this saved edition receipt
          </label>
          <Button type="button" disabled={busy || !approved} onClick={revoke}>
            Revoke edition confirmation
          </Button>
        </section>
      )}
      {mode && (
        <Button type="button" variant="ghost" disabled={busy} onClick={clear}>
          Cancel edition review
        </Button>
      )}
      {busy && <p role="status">Checking saved edition evidence…</p>}
      {message && <p role="alert">{message}</p>}
      <p className="text-xs text-muted">
        Local edition confirmation only: no article verification, official syllabus claim, topic
        coverage or study credit.
      </p>
    </section>
  )
}
