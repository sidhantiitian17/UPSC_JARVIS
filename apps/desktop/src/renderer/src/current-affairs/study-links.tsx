import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useCaStudyLinksText } from '../i18n/screens/ca-study-links'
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
  const t = useCaStudyLinksText()
  const { requestReader } = useGate()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Related | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | true | null>(null)
  const [linksRevision, setLinksRevision] = useState(0)
  const ref = { source_id: sourceId, url }

  async function run(request: () => Promise<Related>, changed = false): Promise<void> {
    if (busy) return
    setBusy(true)
    setLinksRevision((value) => value + 1)
    setError(null)
    try {
      setResult(await request())
      if (changed) onLinksChanged?.()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : true)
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
          {page ? ` · ${t('page', { page })}` : ''}
        </p>
        {saved && <p className="mt-1 text-xs text-muted">{t('saved')}</p>}
        {saved && target.kind === 'node' && (
          <div className="mt-2 rounded border border-line p-2 text-xs text-muted">
            <p className="font-medium">{t('staticEvidence')}</p>
            {target.static_evidence ? (
              <>
                <p>
                  {t('verified', {
                    pages: target.static_evidence.verified_pages,
                    sessions: target.static_evidence.verified_sessions
                  })}
                </p>
                <p>{t('direct', { count: target.static_evidence.direct_recorded_sessions })}</p>
                <p>
                  {target.static_evidence.percent === null
                    ? target.static_evidence.target_pages === null
                      ? t('noTarget')
                      : t('overlap', { count: target.static_evidence.target_pages })
                    : t('targetPercent', { percent: target.static_evidence.percent })}
                </p>
                <p>
                  {target.static_evidence.verified_sessions === 0 ? `${t('noVerified')} ` : ''}
                  {t('evidenceDisclaimer')}
                </p>
              </>
            ) : (
              <p>{t('unavailable')}</p>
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
            <span className="block text-xs">{t('indexed')}</span>
            {excerpt}
          </blockquote>
        )}
        {terms.length > 0 && (
          <p className="mt-1 text-xs text-muted">{t('words', { words: terms.join(', ') })}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {documentId != null && page != null && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => requestReader({ documentId, page })}
            >
              {t('openPage', { page })}
            </Button>
          )}
          {target.kind === 'node' && (
            <Link className="text-sm underline underline-offset-4" to="/syllabus">
              {t('syllabus')}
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
            {t(saved ? 'remove' : target.kind === 'node' ? 'linkNode' : 'linkPassage')}
          </Button>
        </div>
      </li>
    )
  }

  return (
    <div className="mt-3">
      {!result && (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => load()}>
          {t('find')}
        </Button>
      )}
      {busy && (
        <p className="mt-2 text-sm text-muted" role="status">
          {t('checking')}
        </p>
      )}
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error === true ? t('loadError') : error}
        </p>
      )}
      {result && (
        <section className="space-y-3 rounded-lg border border-line p-3" aria-label={t('region')}>
          <p className="text-sm text-muted">{t('help')}</p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              load(query)
            }}
          >
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">
              {t('search')}
              <input
                className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={120}
                placeholder={t('placeholder')}
              />
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>
              {t('searchAction')}
            </Button>
          </form>
          {result.saved.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">{t('yourLinks')}</h3>
              <ul className="space-y-2">
                {result.saved.map((target) => drawTarget(target, true))}
              </ul>
            </div>
          )}
          {result.suggestions.length > 0 ? (
            <div>
              <h3 className="mb-1 text-sm font-semibold">
                {t(result.match_basis === 'headline' ? 'byHeadline' : 'bySearch')}
              </h3>
              <ul className="space-y-2">
                {result.suggestions.map((target) => drawTarget(target, false))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted">{t('noMatches')}</p>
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
