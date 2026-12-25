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
  const fileHelp = useId()
  const [language, setLanguage] = useState('Hindi')
  const [optional, setOptional] = useState('Sociology')
  const [year, setYear] = useState(2026)
  const [selected, setSelected] = useState<ArchiveSlot | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [local, setLocal] = useState<LocalCheck | null>(null)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('No local file checked.')
  const generation = useRef(0)
  const activeRead = useRef<(() => void) | null>(null)

  function cancelLocal(): void {
    generation.current += 1
    activeRead.current?.()
    activeRead.current = null
    setLocal(null)
    setOpen(false)
    setStatus('No local file checked.')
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
      setStatus('Refused: file must be a nonempty PDF up to 64 MiB.')
      return
    }
    setStatus('Checking local bytes…')
    try {
      const read = readLocalPdfFile(file)
      activeRead.current = read.cancel
      const bytes = await read.promise
      if (ticket !== generation.current) return
      activeRead.current = null
      const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 5))
      if (bytes.byteLength > MAX_BYTES || String.fromCharCode(...header) !== '%PDF-') {
        setStatus('Refused: not a bounded PDF.')
        return
      }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (ticket !== generation.current) return
      const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
      if (selected.source.digest && selected.source.digest !== hex) {
        setStatus('Refused: digest differs from the historical edition pin.')
        return
      }
      if (selected.source.digest) {
        setLocal({ bytes, state: 'historical-match' })
        setStatus(
          'Historical byte digest matches your selected authorized local file. Not independently authenticated as official.'
        )
      } else {
        setLocal({ bytes, state: 'owner-unverified' })
        setStatus('Owner-supplied local PDF; no historical digest pin. Edition unverified.')
      }
    } catch {
      if (ticket === generation.current) {
        activeRead.current = null
        setStatus('Could not check local file.')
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
            Mains archive · 2016–2026
          </h2>
          <p className="mt-1 text-sm text-muted">
            Nine written-paper slots per year, including the two qualifying language papers. This is
            historical source metadata, not an installed question corpus.
          </p>
          <p className="mt-2 text-sm tabular-nums">
            {all.filter((slot) => slot.source).length}/99 historical source locators ·{' '}
            {all.filter((slot) => slot.source?.digest).length}/99 historical digest pins ·{' '}
            {local?.state === 'historical-match' ? 1 : 0} current session byte matches
          </p>
        </header>
        <div className="flex flex-wrap gap-3">
          <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm">
            Qualifying Paper A
            <select
              aria-label="Qualifying Paper A"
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
            Optional subject
            <select
              aria-label="Optional subject"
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
          <summary className="cursor-pointer font-medium text-sm">
            Year completeness · all 11 years
          </summary>
          <div className="min-w-0 overflow-x-auto">
            <table
              aria-label="Historical source completeness by year"
              className="mt-2 w-full text-sm tabular-nums"
            >
              <thead>
                <tr className="text-left text-muted">
                  <th scope="col">Year</th>
                  <th scope="col">Locator</th>
                  <th scope="col">Digest pin</th>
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
          Exam year
          <select
            aria-label="Exam year"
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
          aria-label="Nine Mains paper slots"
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
                      ? 'Historical locator + prior digest pin; local import not assumed'
                      : 'Historical locator; edition digest unavailable'
                    : slot.state === 'ambiguous-locator'
                      ? 'Ambiguous historical locators; individual source unverified'
                      : 'No indexed historical locator; publication status unverified'}
                </p>
              </div>
              <Button
                onClick={() => {
                  cancelLocal()
                  setAuthorized(false)
                  setSelected(slot)
                }}
              >
                Select {slot.slot}
              </Button>
            </li>
          ))}
        </ul>
        {selected && (
          <section
            aria-label="Selected paper"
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
                  Historical official-domain locator (not live verified)
                </a>
                {selected.source.digest && (
                  <p className="text-xs text-muted break-all">
                    Historical SHA-256: {selected.source.digest}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm">
                No uniquely indexed paper locator. No release claim. Check the official archive
                yourself.
              </p>
            )}
            <div className="flex flex-wrap gap-3 text-sm">
              <a
                href={selected.year === 2026 ? OFFICIAL_2026_EXAM : OFFICIAL_EXAM_INDEX}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Official examination index · choose {selected.year}
              </a>
              <a
                href={selected.year >= 2024 ? OFFICIAL_PAPERS : OFFICIAL_ARCHIVE}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Current official paper listing
              </a>
            </div>
            {selected.source && (
              <>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    aria-label="I am authorized to use this private local PDF."
                    checked={authorized}
                    onChange={(event) => {
                      cancelLocal()
                      setAuthorized(event.target.checked)
                    }}
                  />
                  I am authorized to use this private local PDF.
                </label>
                <label className="min-w-0 text-sm">
                  Local Mains PDF
                  <input
                    aria-label="Local Mains PDF"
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
                  Choose a nonempty local PDF up to 64 MiB. It stays in this session.
                </p>
                <p role="status" className="text-sm">
                  {status}
                </p>
                {authorized &&
                  local &&
                  (open ? (
                    <>
                      <Button onClick={cancelLocal}>Clear local preview</Button>
                      <Suspense fallback={<p>Loading local preview…</p>}>
                        <Viewer
                          bytes={local.bytes}
                          unverified={local.state === 'owner-unverified'}
                        />
                      </Suspense>
                    </>
                  ) : (
                    <Button onClick={() => setOpen(true)}>
                      {local.state === 'historical-match'
                        ? 'Open digest-matched local PDF'
                        : 'Open unverified private PDF'}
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
            <Button onClick={clearSelection}>Close paper selection</Button>
          </section>
        )}
        <p className="text-xs text-muted">
          Exact historical locators and digest records come from the prior repository manifest;
          individual PDF URLs have not been live rechecked after the official site redesign. No
          automatic fetch, scoring or persistent PDF copy occurs here. Questions go into your bank
          only from a Library PDF and only when you confirm each one. A selected local file remains
          only in this session; it is cleared when switching papers or leaving this screen. For a
          separate permanent study import, use the existing{' '}
          <Link to="/library" className="underline">
            Library
          </Link>{' '}
          workflow with your authorized file. Library import does not verify this archive slot.
          Explicit saved local associations remain pending until checked.
        </p>
      </section>
    </Card>
  )
}
