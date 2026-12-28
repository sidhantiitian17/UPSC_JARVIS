import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { nextZoom } from '../reader/reader-state'
import { problem } from './problem'

type Schemas = components['schemas']
type Training = Schemas['TrainingOut']
type Report = Schemas['AnalysisReport']
type Metrics = Schemas['AnswerMetrics']
type Dot = Schemas['ReviewDot']
type Found = Schemas['TrainingQuestions']['items'][number]

const BASE = '/mains/topper-training'
const MAX_BYTES = 8 * 1024 * 1024
const field = 'mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm'

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function reason(error: unknown, fallback: string): string {
  const detail = error instanceof ApiError && (error.body as { detail?: unknown } | null)?.detail
  return typeof detail === 'string' ? detail : fallback
}

/**
 * Topper training: a booklet question for a topic, my attempt or scan, and a
 * counted (no AI) comparison against the topper basis, with review dots on
 * my scanned copy.
 */
export function TopperTraining(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Topper training</h2>
          <p className="text-sm text-muted">
            Train on a topper booklet question. Your answer is counted against the topper&apos;s
            pattern — introduction, structure, facts, diagram, conclusion, directive and word count.
            No AI: every number comes from the text.
          </p>
        </div>
        <Button
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Open'} topper training`}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close' : 'Open'}
        </Button>
      </div>
      {open && <Panel />}
    </Card>
  )
}

function Panel(): React.JSX.Element {
  const [topic, setTopic] = useState('')
  const [found, setFound] = useState<Found[]>([])
  const [question, setQuestion] = useState('')
  const [marks, setMarks] = useState(15)
  const [name, setName] = useState('')
  const [topperLabel, setTopperLabel] = useState('')
  const [copyKey, setCopyKey] = useState<string | null>(null)
  const [copyPage, setCopyPage] = useState<number | null>(null)
  const [topperText, setTopperText] = useState('')
  const [training, setTraining] = useState<Training | null>(null)
  const [answer, setAnswer] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(reason(e, problem(e)))
    } finally {
      setBusy(false)
    }
  }

  const findQuestion = (): Promise<void> =>
    run(async () => {
      const result = await api<Schemas['TrainingQuestions']>('POST', `${BASE}/question`, {
        topic: topic.trim()
      })
      setFound(result.items)
      setNote(
        result.items.length
          ? 'Question text was read by software from scans, so it can hold mistakes. The page is the source.'
          : 'No topper copy in the index has a question close to this topic. Type a question below instead.'
      )
    })

  const pick = (item: Found): void => {
    setQuestion(item.question)
    setTopperLabel(item.topper_label)
    setCopyKey(item.topper_copy_key)
    setCopyPage(item.topper_page)
    setNote(
      `From ${item.topper_label}${item.topper_page ? `, page ${item.topper_page}` : ''}. ` +
        'Add the topper\u2019s answer text below if you have it; without it the analysis ' +
        'counts against the marks and directive alone.'
    )
  }

  const start = (): Promise<void> =>
    run(async () => {
      const created = await api<Training>('POST', BASE, {
        topic: topic.trim() || 'training',
        question: question.trim(),
        marks,
        user_name: name.trim() || 'You',
        topper_label: topperLabel.trim() || null,
        topper_copy_key: copyKey,
        topper_page: copyPage,
        topper_copy_id: null,
        topper_text: topperText.trim() || null
      })
      setTraining(created)
      setAnswer(created.user_answer)
      setReport(created.analysis)
    })

  const uploadScan = (file: File): Promise<void> =>
    run(async () => {
      if (!training) return
      if (file.size === 0 || file.size > MAX_BYTES) {
        setError('Choose a PDF, PNG or JPEG scan of 8 MB or less.')
        return
      }
      const scan = await api<Schemas['ScanOut']>('POST', `${BASE}/${training.id}/scan`, {
        title: file.name,
        content_base64: toBase64(await file.arrayBuffer())
      })
      setTraining({ ...training, scan })
      setNote(scan.limitations)
    })

  const acceptScan = (): Promise<void> =>
    run(async () => {
      if (!training) return
      const updated = await api<Training>('POST', `${BASE}/${training.id}/scan/accept`)
      setTraining(updated)
      setAnswer(updated.user_answer)
    })

  const analyse = (): Promise<void> =>
    run(async () => {
      if (!training) return
      let current = training
      if (answer.trim() && answer.trim() !== training.user_answer.trim()) {
        current = await api<Training>('PUT', `${BASE}/${training.id}/answer`, {
          answer: answer.trim()
        })
        setTraining(current)
      }
      const result = await api<Report>('POST', `${BASE}/${training.id}/analyse`)
      setReport(result)
      setTraining({ ...current, status: 'analysed', analysis: result })
    })

  return (
    <div className="space-y-4 text-sm">
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!training && (
        <div className="space-y-3">
          <label className="block">
            Topic
            <input
              className={field}
              value={topic}
              maxLength={200}
              placeholder="e.g. federalism, monsoon, ethics in governance"
              onChange={(e) => setTopic(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || topic.trim().length < 3}
            onClick={() => void findQuestion()}
          >
            Find a topper question
          </Button>
          {found.map((item) => (
            <div
              key={`${item.topper_copy_key}-${item.question}`}
              className="space-y-1 border-t border-line pt-2"
            >
              <p>{item.question}</p>
              <p className="text-muted">
                {item.topper_label}
                {item.topper_page ? ` · page ${item.topper_page}` : ''} · {item.match} match
              </p>
              <Button disabled={busy} onClick={() => pick(item)}>
                Train on this question
              </Button>
            </div>
          ))}
          <label className="block">
            Question
            <textarea
              className={field}
              rows={3}
              maxLength={6000}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="block">
              Marks
              <select
                className={field}
                value={marks}
                onChange={(e) => setMarks(Number(e.target.value))}
              >
                <option value={10}>10 marks · 150 words</option>
                <option value={15}>15 marks · 250 words</option>
              </select>
            </label>
            <label className="block">
              Your name
              <input
                className={field}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          </div>
          <label className="block">
            Topper&apos;s answer text (optional, your own transcript)
            <textarea
              className={field}
              rows={4}
              maxLength={16000}
              value={topperText}
              onChange={(e) => setTopperText(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || !question.trim()}
            onClick={() => void start()}
          >
            Start training
          </Button>
        </div>
      )}
      {training && (
        <div className="space-y-4">
          <div>
            <p className="font-medium">{training.question}</p>
            <p className="text-muted">
              {training.marks} marks · {training.target_words} words
              {training.topper_label ? ` · ${training.topper_label}` : ''}
              {training.topper_page ? ` · page ${training.topper_page}` : ''}
            </p>
          </div>
          <label className="block">
            {training.user_name}&apos;s answer
            <textarea
              className={field}
              rows={8}
              maxLength={16000}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            />
          </label>
          <label className="block">
            Upload a scan of my handwritten answer (PDF, PNG or JPEG, kept on this device)
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              className={field}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void uploadScan(file)
              }}
            />
          </label>
          {training.scan && (
            <div className="space-y-2">
              <p>
                Scan kept: {training.scan.pages.length} page(s), OCR {training.scan.ocr_status}.{' '}
                {training.scan.limitations}
              </p>
              {training.scan.pages.some((p) => p.ocr_text.trim()) && (
                <>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2">
                    {training.scan.pages.map((p) => p.ocr_text).join('\n\n')}
                  </pre>
                  <Button disabled={busy} onClick={() => void acceptScan()}>
                    Use OCR text as my answer
                  </Button>
                </>
              )}
            </div>
          )}
          <Button variant="primary" disabled={busy} onClick={() => void analyse()}>
            Analyse
          </Button>
          {report && <ReportView training={training} report={report} />}
        </div>
      )}
    </div>
  )
}

function metricRows(mine: Metrics, topper: Metrics | null | undefined): [string, string, string][] {
  const row = (label: string, a: string, b: string): [string, string, string] => [label, a, b]
  return [
    row('Words', `${mine.word_count} (${mine.word_band})`, topper ? `${topper.word_count}` : '—'),
    row(
      'Introduction',
      `${mine.intro.words} words, ${mine.intro.share_percent}%, ${mine.intro.style}`,
      topper
        ? `${topper.intro.words} words, ${topper.intro.share_percent}%, ${topper.intro.style}`
        : '—'
    ),
    row(
      'Intro template',
      mine.intro.template.join(' → ') || '—',
      topper ? topper.intro.template.join(' → ') || '—' : '—'
    ),
    row(
      'Structure',
      `${mine.structure.paragraphs} paragraphs, ${mine.structure.points} points, ${mine.structure.headings} headings`,
      topper
        ? `${topper.structure.paragraphs} paragraphs, ${topper.structure.points} points, ${topper.structure.headings} headings`
        : '—'
    ),
    row(
      'Facts',
      `${mine.facts.claims} fact sentences, ${mine.facts.per_100_words} per 100 words`,
      topper ? `${topper.facts.claims}, ${topper.facts.per_100_words} per 100 words` : '—'
    ),
    row(
      'Diagram',
      mine.diagram.mentioned ? mine.diagram.kinds.join(', ') : 'none mentioned',
      topper ? (topper.diagram.mentioned ? topper.diagram.kinds.join(', ') : 'none mentioned') : '—'
    ),
    row(
      'Conclusion',
      `${mine.conclusion.words} words, ${mine.conclusion.style}`,
      topper ? `${topper.conclusion.words} words, ${topper.conclusion.style}` : '—'
    ),
    row(
      'Directive',
      mine.directive.names.length
        ? `${mine.directive.names.join(', ')}: ${mine.directive.met.length} met, ${mine.directive.missing.length} missing`
        : 'none recognised',
      topper
        ? `${topper.directive.met.length} met, ${topper.directive.missing.length} missing`
        : '—'
    )
  ]
}

function ReportView({
  training,
  report
}: {
  training: Training
  report: Report
}): React.JSX.Element {
  return (
    <div className="space-y-4 border-t border-line pt-3">
      <p>{report.basis_note}</p>
      <div>
        <p className="text-base font-semibold">
          Practice score: {report.score.practice_score} of {report.score.marks}
        </p>
        <p className="text-muted">{report.score.label}</p>
        <ul className="mt-1 space-y-1">
          {report.score.components.map((c) => (
            <li key={c.kind}>
              <span className="font-medium">{c.kind}</span>:{' '}
              {c.counted ? `${c.earned} of ${c.possible}` : 'not counted'} — {c.how}
            </li>
          ))}
        </ul>
      </div>
      <table className="w-full text-left">
        <thead>
          <tr>
            <th className="py-1 pr-2">Counted</th>
            <th className="py-1 pr-2">{training.user_name}</th>
            <th className="py-1">Topper&apos;s answer</th>
          </tr>
        </thead>
        <tbody>
          {metricRows(report.mine, report.topper).map(([label, a, b]) => (
            <tr key={label} className="border-t border-line">
              <th className="py-1 pr-2 font-medium">{label}</th>
              <td className="py-1 pr-2">{a}</td>
              <td className="py-1">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {report.lacks.length > 0 && (
        <div>
          <h3 className="font-semibold">What is lacking</h3>
          <ul className="list-disc space-y-1 pl-5">
            {report.lacks.map((lack) => (
              <li key={`${lack.kind}-${lack.text}`}>
                {lack.text}{' '}
                <span className="text-muted">
                  Yours: {lack.mine}. Basis: {lack.basis}.
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h3 className="font-semibold">How it should have been written</h3>
        <ol className="list-decimal space-y-1 pl-5">
          {report.guidance.map((step) => (
            <li key={step.step}>
              <span className="font-medium">{step.step}</span>: {step.change}
            </li>
          ))}
        </ol>
      </div>
      {report.corpus && (
        <div>
          <h3 className="font-semibold">Corpus behind this training</h3>
          <p>
            {report.corpus.copies} topper copies, {report.corpus.years}, {report.corpus.toppers}{' '}
            toppers — GS1 {report.corpus.by_paper.GS1}, GS2 {report.corpus.by_paper.GS2}, GS3{' '}
            {report.corpus.by_paper.GS3}, GS4 {report.corpus.by_paper.GS4}, Essay{' '}
            {report.corpus.by_paper.Essay}, Optional {report.corpus.by_paper.Optional} (
            {Object.entries(report.corpus.optional_subjects)
              .map(([subject, count]) => `${subject} ${count}`)
              .join(', ')}
            ).
          </p>
          <p className="text-muted">{report.corpus.note}</p>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            {report.corpus.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <section
          aria-label={`${training.user_name}'s answer`}
          className="rounded-lg bg-surface-2 p-3"
        >
          <h3 className="font-semibold">{training.user_name}</h3>
          <p className="whitespace-pre-wrap">{training.user_answer}</p>
        </section>
        <section aria-label="Topper's answer" className="rounded-lg bg-surface-2 p-3">
          <h3 className="font-semibold">{training.topper_label ?? "Topper's answer"}</h3>
          {training.topper_text ? (
            <p className="whitespace-pre-wrap">{training.topper_text}</p>
          ) : (
            <p className="text-muted">
              The topper&apos;s answer text was not added, so only its counted basis (marks and
              directive) is compared. Open the copy at the publisher from Topper&apos;s answers,
              then paste your transcript when starting a training.
            </p>
          )}
        </section>
      </div>
      {training.scan && <ScanReview training={training} dots={report.dots} />}
    </div>
  )
}

function ScanReview({ training, dots }: { training: Training; dots: Dot[] }): React.JSX.Element {
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState<Dot | null>(null)
  const [imageUrl, setImageUrl] = useState('')
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const urlRef = useRef('')
  const scanPage = training.scan?.pages.find((p) => p.page === page)
  const isPdf = scanPage?.kind === 'pdf'

  useEffect(() => {
    let alive = true
    api<Schemas['ScanFileOut']>('GET', `${BASE}/${training.id}/scan/${page}/file`)
      .then((file) => {
        if (!alive) return
        const bytes = Uint8Array.from(atob(file.content_base64), (c) => c.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes], { type: file.media_type }))
        if (urlRef.current) URL.revokeObjectURL(urlRef.current)
        urlRef.current = url
        setImageUrl(url)
      })
      .catch(() => alive && setImageUrl(''))
    return () => {
      alive = false
    }
  }, [training.id, page])

  const placed = dots.filter((d) => d.placed && d.page === page && d.box)
  const unplaced = dots.filter((d) => !d.placed)
  const width = scanPage?.width || natural?.width || 0
  const height = scanPage?.height || natural?.height || 0

  return (
    <div className="space-y-2">
      <h3 className="font-semibold">Review on my scanned copy</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label="Zoom out"
          disabled={nextZoom(zoom, -1) === undefined}
          onClick={() => setZoom(nextZoom(zoom, -1) ?? zoom)}
        >
          −
        </Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button
          aria-label="Zoom in"
          disabled={nextZoom(zoom, 1) === undefined}
          onClick={() => setZoom(nextZoom(zoom, 1) ?? zoom)}
        >
          +
        </Button>
        {(training.scan?.pages ?? []).map((p) => (
          <Button key={p.page} aria-pressed={page === p.page} onClick={() => setPage(p.page)}>
            Page {p.page}
          </Button>
        ))}
      </div>
      {imageUrl && isPdf && (
        <>
          <iframe
            title="My scanned answer"
            src={imageUrl}
            className="h-[32rem] w-full rounded-lg border border-line"
            style={{ width: `${zoom * 100}%` }}
          />
          <p className="text-muted">
            Dots are not pinned inside a PDF view; the review points for this page are listed below.
          </p>
        </>
      )}
      {imageUrl && !isPdf && (
        <div className="max-h-[36rem] overflow-auto rounded-lg border border-line">
          <div className="relative" style={{ width: `${zoom * 100}%` }}>
            <img
              src={imageUrl}
              alt="My scanned answer"
              className="block w-full"
              onLoad={(e) =>
                setNatural({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight
                })
              }
            />
            {width > 0 &&
              height > 0 &&
              placed.map((dot, index) => (
                <button
                  key={dot.id}
                  type="button"
                  aria-label={`Review dot: ${dot.title}`}
                  className="absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-xs font-bold text-white shadow"
                  style={{
                    left: `${((dot.box?.[0] ?? 0) / width) * 100}%`,
                    top: `${((dot.box?.[1] ?? 0) / height) * 100}%`
                  }}
                  onClick={() => setSelected(dot)}
                >
                  {index + 1}
                </button>
              ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {dots
          .filter((d) => d.placed && d.page === page)
          .map((dot) => (
            <Button key={dot.id} onClick={() => setSelected(dot)}>
              {dot.title}
            </Button>
          ))}
        {unplaced.map((dot) => (
          <Button key={dot.id} onClick={() => setSelected(dot)}>
            {dot.title} (not on the scan)
          </Button>
        ))}
      </div>
      {selected && (
        <div role="status" className="rounded-lg bg-surface-2 p-3">
          <p className="font-medium">{selected.title}</p>
          <p>{selected.review}</p>
          {selected.quote && <p className="text-muted">“{selected.quote}”</p>}
          {!selected.placed && (
            <p className="text-muted">
              This point has no place on the scan, so no dot is pinned for it.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
