import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { readLocalPdfFile } from '../local-pdf-read'
import {
  applyAnswerKey,
  explain,
  listAnswerKeys,
  paperName,
  previewAnswerKey,
  removeAnswerKey,
  type AnswerKeyInput,
  type AnswerKeyPreview,
  type AppliedKey
} from './repair-api'

const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-2'
const LIMIT = 10 * 1024 * 1024
const BUILT_IN_YEAR = 2025

function encode(bytes: ArrayBuffer): string {
  let text = ''
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte)
  return btoa(text)
}

function reasons(skipped: AnswerKeyPreview['skipped']): [string, number[]][] {
  const groups = new Map<string, number[]>()
  for (const { number, reason } of skipped)
    groups.set(reason, [...(groups.get(reason) ?? []), number])
  return Array.from(groups)
}

export function AnswerKeyPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [applied, setApplied] = useState<AppliedKey[]>([])
  const [source, setSource] = useState<'built-in' | 'file'>('built-in')
  const [year, setYear] = useState(String(BUILT_IN_YEAR))
  const [paper, setPaper] = useState<AnswerKeyInput['paper']>('gs-paper-1')
  const [series, setSeries] = useState<AnswerKeyInput['series']>('A')
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [shown, setShown] = useState<{ key: AnswerKeyInput; preview: AnswerKeyPreview } | null>(
    null
  )
  const [seriesOk, setSeriesOk] = useState(false)
  const [orderOk, setOrderOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    let alive = true
    listAnswerKeys()
      .then((rows) => alive && setApplied(rows))
      .catch((e) => alive && setError(explain(e, 'Could not load the applied keys.')))
    return () => {
      alive = false
    }
  }, [turn])

  const reset = (): void => {
    setShown(null)
    setSeriesOk(false)
    setOrderOk(false)
    setNote(null)
    setError(null)
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      await action()
    } catch (e) {
      setError(explain(e, 'That did not work. Nothing was stored.'))
    } finally {
      setBusy(false)
    }
  }

  const preview = (): Promise<void> =>
    run(async () => {
      const key: AnswerKeyInput =
        source === 'built-in'
          ? { year: BUILT_IN_YEAR, paper, series: 'A' }
          : { year: Number(year), paper, series, url: url.trim() }
      if (source === 'file' && file) {
        if (file.size > LIMIT) {
          setError('This file is larger than 10 MB.')
          return
        }
        const bytes = await readLocalPdfFile(file).promise
        if (file.name.toLowerCase().endsWith('.csv')) key.csv_text = new TextDecoder().decode(bytes)
        else key.pdf_base64 = encode(bytes)
      }
      setSeriesOk(false)
      setOrderOk(false)
      setShown({ key, preview: await previewAnswerKey(key) })
    })

  const apply = (): Promise<void> =>
    run(async () => {
      if (!shown) return
      const { changed } = await applyAnswerKey(shown.key, shown.preview.token)
      setShown(null)
      setNote(
        `${changed} answers stored. Each question still needs your own verification to score.`
      )
      setTurn((n) => n + 1)
    })

  const remove = (key: AppliedKey): Promise<void> =>
    run(async () => {
      const { changed } = await removeAnswerKey(key.year, key.paper)
      setShown(null)
      setNote(`${changed} answers from this key were cleared.`)
      setTurn((n) => n + 1)
    })

  const p = shown?.preview
  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-2xl font-semibold">Official answer key</h1>
      </header>
      <p className="text-sm text-muted">
        Answers come only from the official key you choose. Nothing is stored before you confirm.
      </p>
      {applied.length > 0 && (
        <Card>
          <h2 className="font-semibold">Applied keys</h2>
          <ul>
            {applied.map((key) => (
              <li
                key={`${key.year}-${key.paper}`}
                className="flex flex-wrap items-center gap-3 py-2"
              >
                <span>
                  {key.year} {paperName(key.paper)}, Series {key.series}: {key.answers} answers
                </span>
                <Button disabled={busy} onClick={() => void remove(key)}>
                  Take back {key.year} {paperName(key.paper)}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Key
            <select
              className={field}
              value={source}
              onChange={(e) => {
                reset()
                setSource(e.target.value as typeof source)
              }}
            >
              <option value="built-in">2025 Series A, already in the app</option>
              <option value="file">PDF or CSV from this PC</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Paper
            <select
              className={field}
              value={paper}
              onChange={(e) => {
                reset()
                setPaper(e.target.value as typeof paper)
              }}
            >
              <option value="gs-paper-1">GS-I</option>
              <option value="csat">CSAT</option>
            </select>
          </label>
          {source === 'file' && (
            <>
              <label className="flex flex-col gap-1 text-sm">
                Year
                <input
                  type="number"
                  className={field}
                  value={year}
                  onChange={(e) => {
                    reset()
                    setYear(e.target.value)
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Booklet series
                <select
                  className={field}
                  value={series}
                  onChange={(e) => {
                    reset()
                    setSeries(e.target.value as typeof series)
                  }}
                >
                  {['A', 'B', 'C', 'D'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        {source === 'file' && (
          <>
            <label className="flex flex-col gap-1 text-sm">
              Address of the key on upsc.gov.in
              <input
                type="url"
                className={field}
                value={url}
                onChange={(e) => {
                  reset()
                  setUrl(e.target.value)
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Key file (PDF, or CSV with question number and answer)
              <input
                type="file"
                accept=".pdf,.csv"
                onChange={(e) => {
                  reset()
                  setFile(e.target.files?.[0] ?? null)
                }}
              />
            </label>
          </>
        )}
        <div>
          <Button
            variant="primary"
            disabled={busy || (source === 'file' && (!file || !url.trim()))}
            onClick={() => void preview()}
          >
            Preview key
          </Button>
        </div>
      </Card>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      {p && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">
            {p.year} {paperName(p.paper)}, Series {p.series}
          </h2>
          <p>
            {p.matched} answers will be stored. {p.already} already match.{' '}
            {p.dropped.length > 0 && `Dropped by UPSC: ${p.dropped.join(', ')}.`}
          </p>
          {reasons(p.skipped).map(([reason, numbers]) => (
            <p key={reason} className="text-sm text-muted">
              {numbers.length} skipped, {reason}: {numbers.join(', ')}
            </p>
          ))}
          <p className="break-all text-sm text-muted">Key: {p.url}</p>
          <p className="break-all text-sm text-muted">Key file SHA-256: {p.sha256}</p>
          <p className="break-all text-sm text-muted">
            Your questions come from: {p.booklet_url ?? 'no recorded booklet'}
          </p>
          {p.samples.map((s) => (
            <article key={s.number} className="rounded-lg border border-line p-2 text-sm">
              <h3 className="font-semibold">
                Q{s.number}
                {s.page ? `, booklet page ${s.page}` : ''}: answer {s.answer}
              </h3>
              <p className="whitespace-pre-wrap">{s.stem}</p>
              <ol>
                {s.options.map((option, i) => (
                  <li key={i}>
                    ({'abcd'[i]}) {option}
                  </li>
                ))}
              </ol>
            </article>
          ))}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={seriesOk}
              onChange={(e) => setSeriesOk(e.target.checked)}
            />
            My questions come from booklet Series {p.series}.
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={orderOk}
              onChange={(e) => setOrderOk(e.target.checked)}
            />
            I compared the sample numbers above with that booklet, and the order is the same.
          </label>
          <div>
            <Button
              variant="primary"
              disabled={busy || !seriesOk || !orderOk || p.matched === 0}
              onClick={() => void apply()}
            >
              Store {p.matched} answers
            </Button>
          </div>
        </Card>
      )}
    </section>
  )
}
