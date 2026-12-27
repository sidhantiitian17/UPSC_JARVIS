import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { usePyqLabText } from '../../i18n/screens/pyq-lab'
import { Card } from '../../components/ui/card'
import manifest from '../booklet-manifest.json'
import { readLocalPdfFile } from '../local-pdf-read'
import { bookletKeys } from './booklet-keys'
import type { Sheet } from './sheet-mock'

const LIMIT = 64 * 1024 * 1024
const YEARS = Array.from(new Set(manifest.map((m) => m.label.slice(0, 4))))
  .sort()
  .reverse()
const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-2'

const clamp = (value: string, max: number): number =>
  Math.max(1, Math.min(max, Math.floor(Number(value)) || 1))

function decode(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export function OriginalPapers({
  hindi,
  onOpen
}: {
  hindi: boolean
  onOpen: (sheet: Sheet) => void
}): React.JSX.Element {
  const labText = usePyqLabText()
  const [year, setYear] = useState('2025')
  const [saved, setSaved] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ detail: string | null } | null>(null)
  const [count, setCount] = useState('100')
  const [minutes, setMinutes] = useState('120')
  const alive = useRef(true)
  const tr = (en: string, hi: string): string => (hindi ? hi : en)

  useEffect(() => {
    alive.current = true
    api<{ id: string; saved: boolean }[]>('GET', '/pyq/lab/booklets')
      .then((rows) => {
        if (alive.current) setSaved(new Set(rows.filter((r) => r.saved).map((r) => r.id)))
      })
      .catch(() => undefined) // Unknown state shows as not saved; opening still checks the bytes.
    return () => {
      alive.current = false
    }
  }, [])

  async function run(id: string, action: () => Promise<Sheet | null>): Promise<void> {
    setBusy(id)
    setError(null)
    try {
      const sheet = await action()
      if (alive.current && sheet) onOpen(sheet)
    } catch (e) {
      const text = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
      if (alive.current) setError({ detail: typeof text === 'string' ? text : null })
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const download = (id: string): Promise<void> =>
    run(id, async () => {
      await api('POST', `/pyq/lab/booklets/${id}/download`)
      if (alive.current) setSaved((before) => new Set(before).add(id))
      return null
    })

  const open = (id: string, label: string): Promise<void> =>
    run(id, async () => {
      const { base64 } = await api<{ base64: string }>('GET', `/pyq/lab/booklets/${id}/file`).catch(
        (e) => {
          // A missing or altered copy must offer Download again, not a dead Open button.
          if (alive.current)
            setSaved((before) => new Set(Array.from(before).filter((other) => other !== id)))
          throw e
        }
      )
      return {
        title: `UPSC ${label}`,
        bytes: decode(base64),
        book: id,
        count: id.startsWith('gs') ? 100 : 80,
        minutes: 120
      }
    })

  const openLocal = (file: File): Promise<void> =>
    run('local', async () => {
      if (file.size > LIMIT) throw new Error('too large')
      const bytes = await readLocalPdfFile(file).promise
      return {
        title: file.name.slice(0, 300),
        bytes,
        count: clamp(count, 200),
        minutes: clamp(minutes, 240)
      }
    })

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">
          {tr('Original papers · Hindi & English', 'मूल प्रश्नपत्र · हिन्दी और अंग्रेज़ी')}
        </h2>
        <p className="text-sm text-muted">
          {tr(
            'Download fetches the paper from upsc.gov.in once and keeps it on this PC. After that it opens offline. Only the 2025 papers are scored.',
            'डाउनलोड करने पर प्रश्नपत्र एक बार upsc.gov.in से आता है और इसी कंप्यूटर पर रहता है। इसके बाद बिना इंटरनेट के खुलेगा। अंक केवल 2025 के प्रश्नपत्रों में मिलते हैं।'
          )}
        </p>
        <label className="flex items-center gap-2 text-sm">
          {tr('Year', 'वर्ष')}
          <select className={field} value={year} onChange={(e) => setYear(e.target.value)}>
            {YEARS.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <ul className="flex flex-col">
          {manifest
            .filter((m) => m.label.startsWith(year))
            .map(({ id, label }) => (
              <li
                key={id}
                className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0"
              >
                <span className="mr-auto">
                  <b>{label}</b>
                  <span className="ml-2 text-sm text-muted">
                    {bookletKeys[id]
                      ? tr('Scored', 'अंक मिलेंगे')
                      : tr('Not scored', 'अंक नहीं मिलेंगे')}
                    {saved.has(id) && ` · ${tr('Saved on this PC', 'इस कंप्यूटर पर सहेजा गया')}`}
                  </span>
                </span>
                {saved.has(id) ? (
                  <Button
                    aria-label={`${tr('Open', 'खोलें')} ${label}`}
                    disabled={busy !== null}
                    onClick={() => void open(id, label)}
                  >
                    {tr('Open', 'खोलें')}
                  </Button>
                ) : (
                  <Button
                    aria-label={`${tr('Download', 'डाउनलोड')} ${label}`}
                    disabled={busy !== null}
                    onClick={() => void download(id)}
                  >
                    {tr('Download', 'डाउनलोड')}
                  </Button>
                )}
              </li>
            ))}
        </ul>
        {busy && <p role="status">{tr('Working on the paper…', 'प्रश्नपत्र तैयार हो रहा है…')}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error.detail ?? labText('openFailed')}
          </p>
        )}
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{tr('My PDF', 'मेरी पीडीएफ')}</h2>
        <p className="text-sm text-muted">
          {tr(
            'Sit any mock PDF beside a timed answer sheet. The file stays where it is and is not scored.',
            'किसी भी मॉक पीडीएफ को समयबद्ध उत्तर शीट के साथ हल करें। फ़ाइल अपनी जगह रहती है और अंक नहीं जुड़ते।'
          )}
        </p>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="grid gap-1">
            {tr('Questions', 'प्रश्न')}
            <input
              className={`${field} w-24`}
              type="number"
              min={1}
              max={200}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            {tr('Minutes', 'मिनट')}
            <input
              className={`${field} w-24`}
              type="number"
              min={1}
              max={240}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            {tr('Choose a PDF', 'पीडीएफ चुनें')}
            <input
              type="file"
              className="rounded-lg border border-line p-2"
              accept=".pdf,application/pdf"
              disabled={busy !== null}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void openLocal(file)
              }}
            />
          </label>
        </div>
      </Card>
    </div>
  )
}
