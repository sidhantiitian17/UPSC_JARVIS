import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { StudyLinks } from './study-links'
import { EditionConfirmation } from './edition-confirmation'

type Brief = components['schemas']['StudyBriefOut']
type Entry = components['schemas']['BriefEntry']

function todayIst(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  return ['year', 'month', 'day'].map((type) => parts.find((p) => p.type === type)?.value).join('-')
}

function safeLink(url: string | null): string | null {
  try {
    if (!url) return null
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? url : null
  } catch {
    return null
  }
}

export function StudyBrief({
  revision = 0,
  onLinksChanged
}: {
  revision?: number
  onLinksChanged?: () => void
}): React.JSX.Element {
  const [day, setDay] = useState(todayIst)
  const key = `${day}:${revision}`
  const [loaded, setLoaded] = useState<{ key: string; data: Brief } | null>(null)
  const [chosen, setChosen] = useState<Entry | null>(null)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [editionRefresh, setEditionRefresh] = useState(false)
  const seq = useRef(0)
  const result = loaded?.key === key ? loaded.data : null
  const busy = busyKey === key
  const error = errorKey === key

  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )

  async function load(page: number): Promise<void> {
    if (!day || busy) return
    const generation = ++seq.current
    setBusyKey(key)
    setEditionRefresh(false)
    setErrorKey(null)
    setLoaded(null)
    setChosen(null)
    try {
      const data = await api<Brief>(
        'GET',
        `/current-affairs/study-brief?day=${encodeURIComponent(day)}&page=${page}`
      )
      if (generation === seq.current) {
        if (data.day === day && data.page === page) setLoaded({ key, data })
        else setErrorKey(key)
      }
    } catch {
      if (generation === seq.current) setErrorKey(key)
    } finally {
      if (generation === seq.current) setBusyKey(null)
    }
  }

  const refreshEdition = (): void => {
    seq.current += 1
    setLoaded(null)
    setChosen(null)
    setBusyKey(null)
    setEditionRefresh(true)
    onLinksChanged?.()
  }
  return (
    <Card role="region" aria-label="Daily microtheme study brief" className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Daily microtheme study brief</h2>
        <p className="text-sm text-muted">
          Organize saved headlines by owner-linked stored microtheme IDs. Each link can be
          explicitly reconfirmed against the current loaded local ontology; stored labels can
          change. This is local triage, not topic coverage, a news summary, relevance score or
          verified article account.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void load(1)
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Brief publication date (IST)
          <input
            type="date"
            min="0002-01-01"
            max="9998-12-31"
            required
            className="rounded border border-line bg-app-bg p-2"
            value={day}
            onChange={(event) => {
              seq.current += 1
              setDay(event.currentTarget.value)
              setLoaded(null)
              setChosen(null)
              setErrorKey(null)
              setEditionRefresh(false)
              setBusyKey(null)
            }}
          />
        </label>
        <Button type="submit" disabled={busy || !day}>
          {result ? 'Refresh study brief' : 'Load study brief'}
        </Button>
      </form>
      {busy && <p role="status">Reading saved headline metadata…</p>}
      {error && <p role="alert">Could not load this study brief. Try again.</p>}
      {editionRefresh && (
        <p role="status">
          Edition review changed or could not be verified. Load the study brief again before relying
          on any confirmation.
        </p>
      )}
      {loaded && !result && (
        <p role="status">
          Saved links or imports changed. Load the brief again to see current groups.
        </p>
      )}
      {result && (
        <div className="space-y-3">
          <div className="rounded-lg border border-line p-3 text-sm">
            <p className="font-medium">
              {result.total} saved headline records for {result.day} · Page {result.page}
            </p>
            <p className="text-muted">
              This page: {result.page_counts.single} single stored link ·{' '}
              {result.page_counts.multiple} multiple stored links · {result.page_counts.pending} no
              bounded stored group · {result.page_counts.blocked} blocked.
            </p>
            <p className="text-muted">
              {result.edition_verified_count} current ontology editions verified (headline records
              on this page with every bounded stored microtheme link reconfirmed). Edition
              reconfirmation does not establish coverage or study credit.
            </p>
          </div>
          {!result.groups.length && (
            <p className="text-sm text-muted">No saved headlines on this page.</p>
          )}
          {result.groups.map((group) => (
            <section
              key={`${group.classification}:${group.node_id ?? ''}`}
              className="space-y-2 rounded-lg border border-line p-3"
            >
              <h3 className="font-semibold">{group.title}</h3>
              <ul className="space-y-3">
                {group.items.map((entry) => {
                  const href = safeLink(entry.url)
                  const publishedAt = entry.published_at
                  return (
                    <li key={entry.entry_id} className="border-b border-line pb-3 last:border-0">
                      {href && entry.classification !== 'blocked' ? (
                        <a
                          className="break-words font-medium underline underline-offset-4"
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {entry.title}
                        </a>
                      ) : (
                        <p className="font-medium">{entry.title}</p>
                      )}
                      <p className="text-xs text-muted">
                        {entry.source_name}
                        {entry.published_at && (
                          <>
                            {' '}
                            ·{' '}
                            <time dateTime={entry.published_at}>
                              {new Date(entry.published_at).toLocaleString('en-IN', {
                                timeZone: 'Asia/Kolkata'
                              })}{' '}
                              IST
                            </time>
                          </>
                        )}
                      </p>
                      {entry.classification === 'blocked' ? (
                        <p className="text-sm text-muted">
                          Stored source metadata did not match its authorized identity. No source
                          link or practice offered.
                        </p>
                      ) : (
                        <>
                          {href &&
                            publishedAt &&
                            entry.microthemes.map((tag) => (
                              <EditionConfirmation
                                key={`${key}:${entry.entry_id}:${tag.node_id}`}
                                tag={tag}
                                headline={{
                                  source_id: entry.source_id,
                                  source_name: entry.source_name,
                                  url: href,
                                  title: entry.title,
                                  published_at: publishedAt,
                                  provenance: entry.provenance
                                }}
                                onRefresh={refreshEdition}
                              />
                            ))}
                          {entry.classification === 'pending' && (
                            <p className="text-sm text-muted">
                              No bounded reviewed stored microtheme group. Review your local links;
                              no topic was guessed.
                            </p>
                          )}
                          {!!entry.other_node_links && (
                            <p className="text-xs text-muted">
                              {entry.other_node_links} other or unresolved syllabus links (not
                              reviewed stored microtheme rows).
                            </p>
                          )}
                          {entry.classification === 'pending' &&
                            !!entry.reviewed_microtheme_links && (
                              <p className="text-xs text-muted">
                                {entry.reviewed_microtheme_links} stored reviewed microtheme links
                                exceed the bounded list. No subset was assumed.
                              </p>
                            )}

                          <p className="text-xs text-muted">
                            {entry.indexed_links} indexed links · {entry.unresolved_links}{' '}
                            unresolved passage links (file not yet checked)
                          </p>
                          {href && (
                            <Button
                              className="mt-1"
                              variant="secondary"
                              onClick={() => setChosen(entry)}
                            >
                              Review local links for {entry.title}
                            </Button>
                          )}
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button disabled={result.page <= 1} onClick={() => void load(result.page - 1)}>
              Previous brief page
            </Button>
            <Button disabled={!result.has_more} onClick={() => void load(result.page + 1)}>
              Next brief page
            </Button>
          </div>
          {chosen?.url && safeLink(chosen.url) && (
            <section
              className="rounded-lg border border-line p-3"
              aria-label="Selected headline study links"
            >
              <h3 className="font-medium">Selected: {chosen.title}</h3>
              <p className="text-xs text-muted">
                Open the existing local link and exact passage checks. No automatic practice or
                study credit.
              </p>
              <StudyLinks
                key={chosen.entry_id}
                sourceId={chosen.source_id}
                url={chosen.url}
                onLinksChanged={onLinksChanged}
              />
            </section>
          )}
        </div>
      )}
    </Card>
  )
}
