import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { VerifiedPassage } from './verified-passage'
import { RevisionPanel } from './revision-panel'
import { CaMainsPromptPanel } from './mains-prompt-panel'

type Related = components['schemas']['RelatedOut']
type Target = components['schemas']['RelatedTarget']
const PATH = '/current-affairs/related'

export function StudyLinks({
  sourceId,
  url,
  onLinksChanged
}: {
  sourceId: string
  url: string
  onLinksChanged?: () => void
}): React.JSX.Element {
  const { requestReader } = useGate()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Related | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [linksRevision, setLinksRevision] = useState(0)
  const ref = { source_id: sourceId, url }

  async function run(request: () => Promise<Related>, changed = false): Promise<void> {
    if (busy) return
    setBusy(true)
    setLinksRevision((value) => value + 1)
    setError('')
    try {
      setResult(await request())
      if (changed) onLinksChanged?.()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : 'Could not load your local study links.')
    } finally {
      setBusy(false)
    }
  }

  const load = (search?: string): void => {
    void run(() => api<Related>('POST', PATH, search?.trim() ? { ...ref, search } : ref))
  }

  function drawTarget(target: Target, saved: boolean): React.JSX.Element {
    const { title, document_id: documentId, page, excerpt, matched_terms: terms } = target
    return (
      <li key={`${target.kind}-${target.target_id}`} className="rounded-lg border border-line p-3">
        <p className="font-medium">
          {title}
          {page ? ` · Page ${page}` : ''}
        </p>
        {saved && <p className="mt-1 text-xs text-muted">Saved by you</p>}
        {saved && target.kind === 'node' && (
          <div className="mt-2 rounded border border-line p-2 text-xs text-muted">
            <p className="font-medium">Static study evidence</p>
            {target.static_evidence ? (
              <>
                <p>
                  {target.static_evidence.verified_pages} verified-equivalent pages ·{' '}
                  {target.static_evidence.verified_sessions} passed source-check sessions (distinct
                  node and descendant scope).
                </p>
                <p>
                  {target.static_evidence.direct_recorded_sessions} directly tagged recorded
                  sessions (finished or skipped; not necessarily verified).
                </p>
                <p>
                  {target.static_evidence.percent === null
                    ? target.static_evidence.target_pages === null
                      ? 'No page target configured.'
                      : `${target.static_evidence.target_pages} configured target pages across nodes; percentage omitted for overlapping scope allocation.`
                    : `${target.static_evidence.percent}% of configured page targets.`}
                </p>
                <p>
                  {target.static_evidence.verified_sessions === 0
                    ? 'No verified static evidence yet. '
                    : ''}
                  This is not proof of understanding or article correctness.
                </p>
              </>
            ) : (
              <p>Static study evidence is unavailable for this node. No inference made.</p>
            )}
          </div>
        )}
        {saved && target.kind === 'chunk' && !busy && (
          <VerifiedPassage
            key={linksRevision}
            sourceId={sourceId}
            url={url}
            targetId={target.target_id}
            disabled={busy}
          />
        )}
        {!saved && excerpt && (
          <blockquote className="mt-2 whitespace-pre-wrap break-words text-sm text-muted">
            <span className="block text-xs">Indexed preview, not file-verified</span>
            {excerpt}
          </blockquote>
        )}
        {terms.length > 0 && (
          <p className="mt-1 text-xs text-muted">Matched words: {terms.join(', ')}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {documentId != null && page != null && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => requestReader({ documentId, page })}
            >
              Open local page {page}
            </Button>
          )}
          {target.kind === 'node' && (
            <Link className="text-sm underline underline-offset-4" to="/syllabus">
              Open syllabus
            </Link>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  api<Related>(saved ? 'DELETE' : 'PUT', `${PATH}/link`, {
                    ...ref,
                    kind: target.kind,
                    target_id: target.target_id,
                    confirm: true
                  }),
                true
              )
            }
          >
            {saved
              ? 'Remove link'
              : target.kind === 'node'
                ? 'Link syllabus topic'
                : 'Link local passage'}
          </Button>
        </div>
      </li>
    )
  }

  return (
    <div className="mt-3">
      {!result && (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => load()}>
          Find local study links
        </Button>
      )}
      {busy && (
        <p className="mt-2 text-sm text-muted" role="status">
          Checking local study material…
        </p>
      )}
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {result && (
        <section
          className="space-y-3 rounded-lg border border-line p-3"
          aria-label="Local study links"
        >
          <p className="text-sm text-muted">
            These are local keyword matches, not evidence for the article. No article text was
            downloaded. Links are saved only when you choose them.
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              load(query)
            }}
          >
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">
              Search your local study material
              <input
                className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={120}
                placeholder="Or leave blank to use the headline"
              />
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>
              Search local material
            </Button>
          </form>
          {result.saved.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">Your saved links</h3>
              <ul className="space-y-2">
                {result.saved.map((target) => drawTarget(target, true))}
              </ul>
            </div>
          )}
          {result.suggestions.length > 0 ? (
            <div>
              <h3 className="mb-1 text-sm font-semibold">
                {result.match_basis === 'headline'
                  ? 'Suggested by headline words'
                  : 'Matches for your search'}
              </h3>
              <ul className="space-y-2">
                {result.suggestions.map((target) => drawTarget(target, false))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted">
              No new matches. Try another local search or add study material.
            </p>
          )}
          {!busy &&
            result.saved.some((target) => target.kind === 'node') &&
            result.saved.some((target) => target.kind === 'chunk') && (
              <CaMainsPromptPanel
                key={sourceId + ':' + url + ':' + linksRevision}
                sourceId={sourceId}
                url={url}
                saved={result.saved}
              />
            )}
          {result.saved.some((target) => target.kind === 'chunk') && (
            <RevisionPanel sourceId={sourceId} url={url} />
          )}
        </section>
      )}
    </div>
  )
}
