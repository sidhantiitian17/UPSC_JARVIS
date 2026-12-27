import { useLocale } from '../i18n/locale-context'
import { MAINS_MESSAGES, type MainsMessageKey } from '../i18n/screens/mains'
import { screenText } from '../i18n/screens/types'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { readLocalPdfFile } from '../pyq/local-pdf-read'
import { PaperAssociation } from './paper-association'
import { PaperImport } from './paper-import'
import { PAPERS } from './bank-meta'
import {
  choices,
  DEFAULT_CATALOGUE,
  OFFICIAL_2026_EXAM,
  OFFICIAL_ARCHIVE,
  OFFICIAL_EXAM_INDEX,
  OFFICIAL_PAPERS,
  optionalChoices,
  slots,
  YEARS,
  type ArchiveSlot,
  type SourceRow
} from './mains-archive-index'

const Viewer = lazy(() => import('../pyq/booklet-viewer'))
const MAX_BYTES = 64 * 1024 * 1024
type LocalCheck = {
  bytes: ArrayBuffer
  state: 'historical-match' | 'owner-unverified'
}

export function MainsArchivePanel({
  catalogue = DEFAULT_CATALOGUE
}: {
  catalogue?: SourceRow[]
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_MESSAGES, locale, key, vars)
  const fileHelp = useId()
  const [language, setLanguage] = useState('Hindi')
  const [optional, setOptional] = useState('Sociology')
  const [year, setYear] = useState(2026)
  const [selected, setSelected] = useState<ArchiveSlot | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [local, setLocal] = useState<LocalCheck | null>(null)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<MainsMessageKey>('archiveUnchecked')
  const generation = useRef(0)
  const activeRead = useRef<(() => void) | null>(null)

  function cancelLocal(): void {
    generation.current += 1
    activeRead.current?.()
    activeRead.current = null
    setLocal(null)
    setOpen(false)
    setStatus('archiveUnchecked')
  }
  function clearSelection(): void {
    cancelLocal()
    setAuthorized(false)
    setSelected(null)
  }

  useEffect(
    () => () => {
      generation.current += 1
      activeRead.current?.()
    },
    []
  )

  async function check(file: File): Promise<void> {
    cancelLocal()
    const ticket = generation.current
    if (!authorized || !selected?.source) return
    if (file.size > MAX_BYTES || !file.size) {
      setStatus('archiveSizeLimit')
      return
    }
    setStatus('archiveChecking')
    try {
      const read = readLocalPdfFile(file)
      activeRead.current = read.cancel
      const bytes = await read.promise
      if (ticket !== generation.current) return
      activeRead.current = null
      const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 5))
      if (bytes.byteLength > MAX_BYTES || String.fromCharCode(...header) !== '%PDF-') {
        setStatus('archiveInvalid')
        return
      }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (ticket !== generation.current) return
      const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
      if (selected.source.digest && selected.source.digest !== hex) {
        setStatus('archiveDigestMismatch')
        return
      }
      if (selected.source.digest) {
        setLocal({ bytes, state: 'historical-match' })
        setStatus('archiveDigestMatch')
      } else {
        setLocal({ bytes, state: 'owner-unverified' })
        setStatus('archiveUnverified')
      }
    } catch {
      if (ticket === generation.current) {
        activeRead.current = null
        setStatus('archiveCheckFailure')
      }
    }
  }

  const visible = slots(catalogue, year, language, optional)
  const all = YEARS.flatMap((y) => slots(catalogue, y, language, optional))
  return (
    <Card className="min-w-0">
      <section aria-labelledby="mains-archive-title" className="flex min-w-0 flex-col gap-4">
        <header>
          <h2 id="mains-archive-title" className="text-xl font-semibold">
            {m('archiveHeading')}
          </h2>
          <p className="mt-1 text-sm text-muted">{m('archiveIntro')}</p>
          <p className="mt-2 text-sm tabular-nums">
            {m('archiveCounts', {
              locators: all.filter((slot) => slot.source).length,
              pins: all.filter((slot) => slot.source?.digest).length,
              matches: local?.state === 'historical-match' ? 1 : 0
            })}
          </p>
        </header>
        <div className="flex flex-wrap gap-3">
          <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm">
            {m('archiveLanguage')}
            <select
              aria-label={m('archiveLanguage')}
              value={language}
              onChange={(event) => {
                clearSelection()
                setLanguage(event.target.value)
              }}
              className="min-w-0 max-w-full rounded border border-line bg-surface p-2"
            >
              {choices(catalogue, 'language-a').map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm">
            {m('archiveOptional')}
            <select
              aria-label={m('archiveOptional')}
              value={optional}
              onChange={(event) => {
                clearSelection()
                setOptional(event.target.value)
              }}
              className="min-w-0 max-w-full rounded border border-line bg-surface p-2"
            >
              {optionalChoices(catalogue).map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          </label>
        </div>
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer font-medium text-sm">{m('archiveComplete')}</summary>
          <div className="min-w-0 overflow-x-auto">
            <table aria-label={m('archiveTable')} className="mt-2 w-full text-sm tabular-nums">
              <thead>
                <tr className="text-left text-muted">
                  <th scope="col">{m('archiveYear')}</th>
                  <th scope="col">{m('archiveLocator')}</th>
                  <th scope="col">{m('archivePin')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {YEARS.map((y) => {
                  const matching = all.filter((slot) => slot.year === y)
                  return (
                    <tr key={y}>
                      <th scope="row" className="py-1 text-left">
                        <Button
                          variant="ghost"
                          className="px-2"
                          onClick={() => {
                            clearSelection()
                            setYear(y)
                          }}
                        >
                          {y}
                        </Button>
                      </th>
                      <td>{matching.filter((slot) => slot.source).length}/9</td>
                      <td>{matching.filter((slot) => slot.source?.digest).length}/9</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </details>
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          {m('archiveExamYear')}
          <select
            aria-label={m('archiveExamYear')}
            value={year}
            onChange={(event) => {
              clearSelection()
              setYear(Number(event.target.value))
            }}
            className="min-w-0 max-w-full rounded border border-line bg-surface p-2"
          >
            {YEARS.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <ul
          aria-label={m('archiveSlots')}
          className="divide-y divide-line rounded-lg border border-line"
        >
          {visible.map((slot) => (
            <li key={slot.slot} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <p className="font-medium break-words">
                  {slot.label}
                  {slot.choice ? ` · ${slot.choice}` : ''}
                </p>
                <p className="text-xs text-muted">
                  {slot.source
                    ? slot.source.digest
                      ? m('archiveHasPin')
                      : m('archiveHasLocator')
                    : slot.state === 'ambiguous-locator'
                      ? m('archiveAmbiguous')
                      : m('archiveAbsent')}
                </p>
              </div>
              <Button
                onClick={() => {
                  cancelLocal()
                  setAuthorized(false)
                  setSelected(slot)
                }}
              >
                {m('archiveSelect', { slot: slot.slot })}
              </Button>
            </li>
          ))}
        </ul>
        {selected && (
          <section
            aria-label={m('archiveSelected')}
            className="flex min-w-0 flex-col gap-3 rounded-lg border border-line p-3 [overflow-wrap:anywhere]"
          >
            <h3 className="font-semibold">
              {selected.year} · {selected.label}
              {selected.choice ? ` · ${selected.choice}` : ''}
            </h3>
            {selected.source ? (
              <>
                <p className="text-sm break-words">{selected.source.title}</p>
                <a
                  className="text-sm underline break-all"
                  href={selected.source.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {m('archiveOfficialLocator')}
                </a>
                {selected.source.digest && (
                  <p className="text-xs text-muted break-all">
                    {m('archiveSHA', { digest: selected.source.digest })}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm">{m('archiveMissing')}</p>
            )}
            <div className="flex flex-wrap gap-3 text-sm">
              <a
                href={selected.year === 2026 ? OFFICIAL_2026_EXAM : OFFICIAL_EXAM_INDEX}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {m('archiveOfficialIndex', { year: selected.year })}
              </a>
              <a
                href={selected.year >= 2024 ? OFFICIAL_PAPERS : OFFICIAL_ARCHIVE}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {m('archiveListing')}
              </a>
            </div>
            {selected.source && (
              <>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    aria-label={m('archiveConsent')}
                    checked={authorized}
                    onChange={(event) => {
                      cancelLocal()
                      setAuthorized(event.target.checked)
                    }}
                  />
                  {m('archiveConsent')}
                </label>
                <label className="min-w-0 text-sm">
                  {m('archivePDF')}
                  <input
                    aria-label={m('archivePDF')}
                    aria-describedby={fileHelp}
                    className="block w-full min-w-0 max-w-full"
                    type="file"
                    accept=".pdf,application/pdf"
                    disabled={!authorized}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      if (file) void check(file)
                    }}
                  />
                </label>
                <p id={fileHelp} className="text-xs text-muted">
                  {m('archiveFileHelp')}
                </p>
                <p role="status" className="text-sm">
                  {m(status)}
                </p>
                {authorized &&
                  local &&
                  (open ? (
                    <>
                      <Button onClick={cancelLocal}>{m('archiveClear')}</Button>
                      <Suspense fallback={<p>{m('archiveLoading')}</p>}>
                        <Viewer
                          bytes={local.bytes}
                          unverified={local.state === 'owner-unverified'}
                        />
                      </Suspense>
                    </>
                  ) : (
                    <Button onClick={() => setOpen(true)}>
                      {local.state === 'historical-match'
                        ? m('archiveOpenMatch')
                        : m('archiveOpenUnverified')}
                    </Button>
                  ))}
              </>
            )}
            <PaperAssociation
              key={`${selected.year}:${selected.slot}:${selected.choice}`}
              slot={selected}
            />
            {(PAPERS as string[]).includes(selected.slot) && (
              <PaperImport
                key={`import:${selected.year}:${selected.slot}:${selected.choice}`}
                slot={selected}
              />
            )}
            <Button onClick={clearSelection}>{m('archiveClose')}</Button>
          </section>
        )}
        <p className="text-xs text-muted">
          {m('archiveFooter1')}{' '}
          <Link to="/library" className="underline">
            {m('archiveLibrary')}
          </Link>{' '}
          {m('archiveFooter2')}
        </p>
      </section>
    </Card>
  )
}
