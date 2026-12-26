import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import {
  currentAffairsDigest,
  importCurrentAffairsSnapshot,
  listCurrentAffairsSources,
  type CurrentAffairsDigest,
  type CurrentAffairsSource
} from '../api/current-affairs'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { PracticeQueue } from '../current-affairs/practice-queue'
import { MonthlyPanel } from '../current-affairs/monthly-panel'
import { ReadingPanel } from '../current-affairs/reading-panel'
import { StudyLinks } from '../current-affairs/study-links'
import { PlacesPanel } from '../current-affairs/places-panel'
import { TrackerPanel } from '../current-affairs/tracker-panel'
import { StudyBrief } from '../current-affairs/study-brief'
import { DailyDigest } from '../current-affairs/daily-digest'
import { LiveSources } from '../current-affairs/live-sources'
import { BillSuggestions } from '../current-affairs/bill-observation'
import { useGate } from '../gate/gate-host'

const MAX_FEED_BYTES = 512 * 1024
const indiaDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'Asia/Kolkata'
})

function errorMessage(error: unknown, fallback: string): string {
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? detail : fallback
}

export function CurrentAffairsScreen(): React.JSX.Element {
  const { privacyRevision } = useGate()
  const [sources, setSources] = useState<CurrentAffairsSource[]>([])
  const [sourceId, setSourceId] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [importStatus, setImportStatus] = useState('')
  const [importError, setImportError] = useState('')
  const [day, setDay] = useState('')
  const [revision, setRevision] = useState(0)
  const [trackerRevision, setTrackerRevision] = useState(0)
  const [briefRevision, setBriefRevision] = useState(0)
  const linksChanged = (): void => setBriefRevision((old) => old + 1)
  const [digest, setDigest] = useState<CurrentAffairsDigest | null>(null)
  const [digestError, setDigestError] = useState('')
  // A list page is not a feed file, and a link-only publisher's terms rule out saving its feed.
  const importable = sources.filter((item) => item.kind !== 'page' && !item.link_only)
  const source = importable.find((item) => item.id === sourceId)
  const live = sources.some((item) => item.live?.enabled)

  useEffect(() => {
    let active = true
    void listCurrentAffairsSources()
      .then((registry) => {
        if (!active) return
        setSources(registry.sources)
        setSourceId(
          (old) =>
            old ||
            (registry.sources.find((item) => item.kind !== 'page' && !item.link_only)?.id ?? '')
        )
      })
      .catch(() => {
        if (active) setSourceError('Could not load sources. Restart the local app and try again.')
      })
    return () => {
      active = false
    }
  }, [privacyRevision])

  useEffect(() => {
    let active = true
    void currentAffairsDigest(day)
      .then((result) => {
        if (active) setDigest(result)
      })
      .catch((error) => {
        if (active) setDigestError(errorMessage(error, 'Could not load your saved headlines.'))
      })
    return () => {
      active = false
    }
  }, [day, revision, privacyRevision])

  function refresh(): void {
    setDigest(null)
    setDigestError('')
    setRevision((old) => old + 1)
    linksChanged()
  }

  async function importSnapshot(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!source || !file || importing) return
    setImportStatus('')
    setImportError('')
    if (file.size > MAX_FEED_BYTES) {
      setImportError('Choose a snapshot no larger than 512 KiB.')
      return
    }
    setImporting(true)
    try {
      let xml: string
      try {
        xml = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        setImportError('Could not read this file as UTF-8. Choose a saved UTF-8 XML feed.')
        return
      }
      const result = await importCurrentAffairsSnapshot(source.id, xml)
      setImportStatus(
        `${result.inserted} saved, ${result.duplicates} duplicates, ${result.skipped} skipped.`
      )
      setFile(null)
      if (picker.current) picker.current.value = ''
      refresh()
    } catch (error) {
      setImportError(
        errorMessage(error, 'Could not import this snapshot. Check the format and try again.')
      )
    } finally {
      setImporting(false)
    }
  }

  const fieldClass = 'min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-fg'
  const linkClass =
    'font-medium underline decoration-line underline-offset-4 hover:decoration-current'

  return (
    <section className="flex flex-col gap-6" aria-labelledby="current-affairs-title">
      <header>
        <h1 id="current-affairs-title" className="text-2xl font-semibold tracking-tight">
          Current Affairs
        </h1>
        <p className="mt-1 text-sm text-muted">
          Read saved headlines by publication date.{' '}
          {live
            ? 'Sources you turned on are checked only when you choose Check now.'
            : 'No automatic downloads: every live source is off.'}
        </p>
      </header>
      <LiveSources
        sources={sources}
        onRegistry={(registry) => setSources(registry.sources)}
        onChecked={refresh}
      />
      <DailyDigest day={day} revision={briefRevision} onLinksChanged={linksChanged} />
      <ReadingPanel day={day} hasItems={!!digest?.items.length} />
      <StudyBrief revision={briefRevision} onLinksChanged={linksChanged} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,23rem)]">
        <Card role="region" aria-label="Headline digest" className="min-w-0">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
            <div>
              <h2 className="text-lg font-semibold">Headline digest</h2>
              <p className="mt-1 text-xs text-muted">Latest 50 saved entries, newest first.</p>
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium">
              Publication date (IST)
              <input
                className={fieldClass}
                type="date"
                value={day}
                onChange={(event) => {
                  setDigest(null)
                  setDigestError('')
                  setDay(event.currentTarget.value)
                }}
              />
            </label>
          </div>
          {digestError ? (
            <div className="mt-4 flex flex-wrap gap-3">
              <p className="text-sm text-danger" role="alert">
                {digestError}
              </p>
              <Button onClick={refresh}>Retry digest</Button>
            </div>
          ) : !digest ? (
            <p className="pt-4 text-sm text-muted" role="status">
              Loading saved headlines…
            </p>
          ) : digest.items.length === 0 ? (
            <p className="pt-4 text-sm text-muted">
              {day
                ? 'No headlines saved for this date.'
                : 'No headlines saved yet. Turn on a live source or import a local snapshot.'}
            </p>
          ) : (
            <ol className="divide-y divide-line">
              {digest.items.map((entry) => (
                <li className="min-w-0 py-4" key={`${entry.source_id}:${entry.url}`}>
                  <a
                    className={`break-words ${linkClass}`}
                    href={entry.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {entry.title}
                  </a>
                  <p className="mt-1 text-xs text-muted">
                    {entry.source_name} /{' '}
                    <time dateTime={entry.published_at}>
                      {indiaDate.format(new Date(entry.published_at))}
                    </time>
                    {entry.provenance === 'publisher_feed' && ' / fetched from the publisher feed'}
                  </p>
                  {entry.summary && (
                    <p className="mt-1 break-words text-sm text-muted">
                      Publisher summary: {entry.summary}
                    </p>
                  )}
                  <StudyLinks
                    sourceId={entry.source_id}
                    url={entry.url}
                    onLinksChanged={linksChanged}
                  />
                </li>
              ))}
            </ol>
          )}
          <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
            {digest?.items.some((entry) => entry.provenance === 'publisher_feed')
              ? 'Unverified headlines, copied as published.'
              : 'Unverified local snapshot.'}{' '}
            Check the source before using a headline as evidence.
          </p>
        </Card>

        <Card role="region" aria-label="Import local snapshot">
          <h2 className="text-lg font-semibold">Import a local snapshot</h2>
          <p className="my-3 text-sm text-muted">
            Save a publisher RSS or Atom feed as XML, then choose that file below. Only titles,
            links and dates are saved on this device.
          </p>
          {sourceError && (
            <p className="text-sm text-danger" role="alert">
              {sourceError}
            </p>
          )}
          {importable.length > 0 && (
            <form className="flex flex-col gap-3" onSubmit={(event) => void importSnapshot(event)}>
              <label className="flex flex-col gap-1 text-sm">
                Publisher
                <select
                  className={fieldClass}
                  value={sourceId}
                  disabled={importing}
                  onChange={(event) => setSourceId(event.currentTarget.value)}
                >
                  {importable.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {source && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                  <a
                    href={source.feed_url ?? source.catalogue_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    {source.feed_url ? 'Open official feed' : 'Open publisher site'}
                  </a>
                  {source.copyright_url && (
                    <a
                      href={source.copyright_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={linkClass}
                    >
                      Publisher reuse policy
                    </a>
                  )}
                </div>
              )}
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                Feed snapshot file
                <input
                  ref={picker}
                  className="w-full rounded-lg border border-line bg-app-bg p-2 text-xs"
                  type="file"
                  disabled={importing}
                  accept=".xml,.rss,.atom,application/xml,application/rss+xml,application/atom+xml,text/xml"
                  onChange={(event) => {
                    setFile(event.currentTarget.files?.[0] ?? null)
                    setImportError('')
                    setImportStatus('')
                  }}
                />
              </label>
              <Button variant="primary" type="submit" disabled={!file || !source || importing}>
                {importing ? 'Importing…' : 'Import local snapshot'}
              </Button>
              {importError && (
                <p className="text-sm text-danger" role="alert">
                  {importError}
                </p>
              )}
              {importStatus && (
                <p className="text-sm text-muted" role="status">
                  {importStatus}
                </p>
              )}
            </form>
          )}
        </Card>
      </div>
      <PlacesPanel key={`places-${revision}`} entries={digest?.items ?? []} />
      <BillSuggestions
        key={`bills-${revision}`}
        onAdded={() => {
          setTrackerRevision((old) => old + 1)
          setRevision((old) => old + 1)
        }}
      />
      <TrackerPanel key={`tracker-${trackerRevision}`} entries={digest?.items ?? []} />
      <MonthlyPanel key={revision} />
      <PracticeQueue key={`practice-${revision}`} />
    </section>
  )
}
