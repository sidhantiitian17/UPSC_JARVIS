import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useLocale } from '../i18n/locale-context'
import { screenText } from '../i18n/screens/types'
import { TOPPER_TRAINING_MESSAGES } from '../i18n/screens/topper-training'
import { pdfjsEngine } from '../reader/pdfjs-engine'
import type { PdfDocHandle } from '../reader/pdf-engine'
import { nextZoom } from '../reader/reader-state'
import { problem } from './problem'

type Schemas = components['schemas']
type Training = Schemas['TrainingOut']
type Report = Schemas['AnalysisReport']
type Metrics = Schemas['AnswerMetrics']
type Dot = Schemas['ReviewDot']
type Found = Schemas['TrainingQuestions']['items'][number]

function useText() {
  const { locale } = useLocale()
  return (key: keyof typeof TOPPER_TRAINING_MESSAGES.en, vars?: Record<string, string | number>) =>
    screenText(TOPPER_TRAINING_MESSAGES, locale, key, vars)
}
type Text = ReturnType<typeof useText>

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
export function TopperTraining(): React.JSX.Element | null {
  const { annotationsLocked, privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return (
    <div hidden={annotationsLocked} inert={annotationsLocked}>
      <ActiveTopperTraining key={privacyRevision} />
    </div>
  )
}

function ActiveTopperTraining(): React.JSX.Element {
  const t = useText()
  const [open, setOpen] = useState(false)
  const [blocked, setBlocked] = useState(false)
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{t('title')}</h2>
          <p className="text-sm text-muted">{t('desc')}</p>
        </div>
        <Button
          aria-expanded={open}
          disabled={open && blocked}
          aria-label={t(open ? 'closeLabel' : 'openLabel')}
          onClick={() => setOpen(!open)}
        >
          {t(open ? 'close' : 'open')}
        </Button>
      </div>
      {open && <Panel onBlocked={setBlocked} />}
    </Card>
  )
}

function Panel({ onBlocked }: { onBlocked: (value: boolean) => void }): React.JSX.Element {
  const t = useText()
  const active = useRef(true)
  const lock = useRef(false)
  const listEpoch = useRef(0)
  const [saved, setSaved] = useState<Training[]>([])
  const [scanGeneration, setScanGeneration] = useState(0)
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

  const dirty = training !== null && answer !== training.user_answer
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    onBlocked(busy || dirty)
  }, [busy, dirty, onBlocked])

  async function run(work: () => Promise<void>): Promise<void> {
    if (lock.current || !active.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      if (active.current) setError(reason(e, problem(e)))
    } finally {
      lock.current = false
      if (active.current) setBusy(false)
    }
  }

  const refreshSaved = (): Promise<void> =>
    run(async () => {
      const epoch = ++listEpoch.current
      const list = await api<Schemas['TrainingList']>('GET', BASE)
      if (active.current && epoch === listEpoch.current) setSaved(list.items)
    })
  useEffect(() => {
    let alive = true
    const epoch = ++listEpoch.current
    api<Schemas['TrainingList']>('GET', BASE)
      .then((value) => {
        if (alive && epoch === listEpoch.current) setSaved(value.items)
      })
      .catch(() => {
        if (alive && epoch === listEpoch.current) setError(t('listError'))
      })
    return () => {
      alive = false
    }
    // Fetch on mount, not on draft or locale changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const restore = (id: number): Promise<void> =>
    run(async () => {
      const item = await api<Training>('GET', `${BASE}/${id}`)
      if (!active.current || item.id !== id) return
      setTraining(item)
      setAnswer(item.user_answer)
      setReport(item.status === 'analysed' ? item.analysis : null)
      setScanGeneration((n) => n + 1)
      setNote('')
    })
  const returnToList = (): void => {
    if (dirty || busy) return
    setTraining(null)
    setReport(null)
    setAnswer('')
    setNote('')
    void refreshSaved()
  }
  const saveDraft = (): Promise<void> =>
    run(async () => {
      if (!training || !answer.trim()) return
      const updated = await api<Training>('PUT', `${BASE}/${training.id}/answer`, {
        answer: answer.trim()
      })
      if (!active.current || updated.id !== training.id) return
      setTraining(updated)
      setAnswer(updated.user_answer)
      setReport(null)
    })

  const findQuestion = (): Promise<void> =>
    run(async () => {
      const result = await api<Schemas['TrainingQuestions']>('POST', `${BASE}/question`, {
        topic: topic.trim()
      })
      if (!active.current) return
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
      if (!active.current) return
      setTraining(created)
      setAnswer(created.user_answer)
      setReport(created.analysis)
    })

  const uploadScan = (file: File): Promise<void> =>
    run(async () => {
      if (!training) return
      if (file.size === 0 || file.size > MAX_BYTES) {
        setError(t('fileSize'))
        return
      }
      setReport(null)
      const scan = await api<Schemas['ScanOut']>('POST', `${BASE}/${training.id}/scan`, {
        title: file.name,
        content_base64: toBase64(await file.arrayBuffer())
      })
      if (!active.current || scan.training_id !== training.id) return
      const fresh = await api<Training>('GET', `${BASE}/${training.id}`)
      if (!active.current || fresh.id !== training.id) return
      // Read the saved revision before allowing any owner acceptance.
      if (!fresh.scan || fresh.scan.revision !== scan.revision) {
        setTraining(fresh)
        setScanGeneration((n) => n + 1)
        setError(t('scanChanged'))
        return
      }
      setTraining({ ...fresh, analysis: null, status: 'draft' })
      setScanGeneration((n) => n + 1)
      setNote('')
    })

  const acceptScan = (): Promise<void> =>
    run(async () => {
      if (!training) return
      if (dirty || training.scan?.ocr_status !== 'read') return
      setReport(null)
      const updated = await api<Training>('POST', `${BASE}/${training.id}/scan/accept`, {
        expected_scan_revision: training.scan.revision,
        expected_training_updated_at: training.updated_at
      })
      if (!active.current || updated.id !== training.id) return
      setTraining(updated)
      setAnswer(updated.user_answer)
      setReport(null)
    })

  const analyse = (): Promise<void> =>
    run(async () => {
      if (!training || !answer.trim()) return
      setReport(null)
      let current = training
      if (answer.trim() && answer.trim() !== training.user_answer.trim()) {
        current = await api<Training>('PUT', `${BASE}/${training.id}/answer`, {
          answer: answer.trim()
        })
        if (!active.current || current.id !== training.id) return
        setTraining(current)
        setAnswer(current.user_answer)
      }
      await api<Report>('POST', `${BASE}/${training.id}/analyse`)
      if (!active.current) return
      const fresh = await api<Training>('GET', `${BASE}/${training.id}`)
      if (!active.current || fresh.id !== current.id) return
      // Never attach an in-flight report to an independently changed answer or scan.
      if (
        fresh.user_answer !== current.user_answer ||
        fresh.scan?.revision !== current.scan?.revision ||
        fresh.status !== 'analysed' ||
        !fresh.analysis
      ) {
        setTraining(fresh)
        setScanGeneration((n) => n + 1)
        setError(t('attemptChanged'))
        return
      }
      setTraining(fresh)
      setReport(fresh.analysis)
    })

  return (
    <div className="space-y-4 text-sm">
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!training && (
        <div className="space-y-3">
          <h3>{t('saved')}</h3>
          <Button disabled={busy} onClick={() => void refreshSaved()}>
            {t('refresh')}
          </Button>
          {saved.map((item) => (
            <div key={item.id}>
              <span>{item.question}</span>{' '}
              <Button disabled={busy} onClick={() => void restore(item.id)}>
                {t('resume', { id: item.id })}
              </Button>
            </div>
          ))}
          <label className="block">
            {t('topic')}
            <input
              className={field}
              disabled={busy}
              value={topic}
              maxLength={200}
              placeholder={t('topicExample')}
              onChange={(e) => setTopic(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || topic.trim().length < 3}
            onClick={() => void findQuestion()}
          >
            {t('find')}
          </Button>
          {found.map((item) => (
            <div
              key={`${item.topper_copy_key}-${item.question}`}
              className="space-y-1 border-t border-line pt-2"
            >
              <p>{item.question}</p>
              <p className="text-muted">
                {item.topper_label}
                {item.topper_page ? ` · ${t('page', { page: item.topper_page })}` : ''} ·{' '}
                {t(item.match === 'same' ? 'sameMatch' : 'similarMatch')}
              </p>
              <Button disabled={busy} onClick={() => pick(item)}>
                {t('train')}
              </Button>
            </div>
          ))}
          <label className="block">
            {t('question')}
            <textarea
              className={field}
              disabled={busy}
              rows={3}
              maxLength={6000}
              value={question}
              onChange={(e) => {
                setQuestion(e.target.value)
                if (copyKey !== null) {
                  // Editing a copied question makes it a custom owner question.
                  // Never carry the original booklet/page identity with a changed stem.
                  setCopyKey(null)
                  setCopyPage(null)
                  setTopperLabel('')
                  setNote(t('customQuestion'))
                }
              }}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="block">
              {t('marks')}
              <select
                className={field}
                disabled={busy}
                value={marks}
                onChange={(e) => setMarks(Number(e.target.value))}
              >
                <option value={10}>{t('marksWords', { marks: 10, words: 150 })}</option>
                <option value={15}>{t('marksWords', { marks: 15, words: 250 })}</option>
              </select>
            </label>
            <label className="block">
              {t('name')}
              <input
                className={field}
                disabled={busy}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          </div>
          <label className="block">
            {t('transcript')}
            <textarea
              className={field}
              disabled={busy}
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
            {t('start')}
          </Button>
        </div>
      )}
      {training && (
        <div className="space-y-4">
          <div>
            <p className="font-medium">{training.question}</p>
            <p className="text-muted">
              {t('marksWords', { marks: training.marks, words: training.target_words })}
              {training.topper_label ? ` · ${training.topper_label}` : ''}
              {training.topper_page ? ` · ${t('page', { page: training.topper_page })}` : ''}
            </p>
          </div>
          <label className="block">
            {t('answerLabel', { name: training.user_name })}
            <textarea
              className={field}
              disabled={busy}
              rows={8}
              maxLength={16000}
              value={answer}
              onChange={(e) => {
                setAnswer(e.target.value)
                setReport(null)
              }}
            />
          </label>
          <label className="block">
            {t('upload')}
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
                {t('scanKept', {
                  pages: training.scan.pages.length,
                  status: t(training.scan.ocr_status === 'read' ? 'ocrRead' : 'ocrUnavailable')
                })}{' '}
                {t(training.scan.ocr_status === 'read' ? 'ocrDisclaimer' : 'ocrNoText')}
              </p>
              {training.scan.ocr_status === 'read' &&
                training.scan.pages.some((p) => p.ocr_text.trim()) && (
                  <>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2">
                      {training.scan.pages.map((p) => p.ocr_text).join('\n\n')}
                    </pre>
                    <Button disabled={busy || dirty} onClick={() => void acceptScan()}>
                      {t('accept')}
                    </Button>
                  </>
                )}
            </div>
          )}
          {dirty && <p role="status">{t('unsaved')}</p>}
          <Button disabled={busy || !dirty || !answer.trim()} onClick={() => void saveDraft()}>
            {t('save')}
          </Button>
          <Button
            disabled={busy || !dirty}
            onClick={() => {
              setAnswer(training.user_answer)
              setReport(training.analysis)
            }}
          >
            {t('discard')}
          </Button>
          <Button disabled={busy || dirty} onClick={returnToList}>
            {t('back')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !answer.trim()}
            onClick={() => void analyse()}
          >
            {t('analyse')}
          </Button>
          {report && !dirty && <ReportView training={training} report={report} />}
          {training.scan && (
            <ScanReview
              key={`${training.id}:${training.scan.revision}:${scanGeneration}`}
              training={training}
              dots={!busy && !dirty ? (report?.dots ?? []) : []}
            />
          )}
        </div>
      )}
    </div>
  )
}

function metricRows(
  t: Text,
  mine: Metrics,
  topper: Metrics | null | undefined
): [string, string, string][] {
  const row = (label: string, a: string, b: string): [string, string, string] => [label, a, b]
  return [
    row(t('word'), `${mine.word_count} (${mine.word_band})`, topper ? `${topper.word_count}` : '—'),
    row(
      t('intro'),
      t('introCount', {
        words: mine.intro.words,
        share: mine.intro.share_percent,
        style: mine.intro.style
      }),
      topper
        ? t('introCount', {
            words: topper.intro.words,
            share: topper.intro.share_percent,
            style: topper.intro.style
          })
        : '—'
    ),
    row(
      t('introTemplate'),
      mine.intro.template.join(' → ') || '—',
      topper ? topper.intro.template.join(' → ') || '—' : '—'
    ),
    row(
      t('structure'),
      t('structureCount', {
        paragraphs: mine.structure.paragraphs,
        points: mine.structure.points,
        headings: mine.structure.headings
      }),
      topper
        ? t('structureCount', {
            paragraphs: topper.structure.paragraphs,
            points: topper.structure.points,
            headings: topper.structure.headings
          })
        : '—'
    ),
    row(
      t('facts'),
      t('factCount', { claims: mine.facts.claims, rate: mine.facts.per_100_words }),
      topper ? `${topper.facts.claims}, ${topper.facts.per_100_words} per 100 words` : '—'
    ),
    row(
      t('diagram'),
      mine.diagram.mentioned ? mine.diagram.kinds.join(', ') : t('noneMentioned'),
      topper
        ? topper.diagram.mentioned
          ? topper.diagram.kinds.join(', ')
          : t('noneMentioned')
        : '—'
    ),
    row(
      t('conclusion'),
      t('conclusionCount', { words: mine.conclusion.words, style: mine.conclusion.style }),
      topper
        ? t('conclusionCount', { words: topper.conclusion.words, style: topper.conclusion.style })
        : '—'
    ),
    row(
      t('directive'),
      mine.directive.names.length
        ? t('directiveCount', {
            names: mine.directive.names.join(', '),
            met: mine.directive.met.length,
            missing: mine.directive.missing.length
          })
        : t('noneRecognised'),
      topper
        ? t('directiveCounts', {
            met: topper.directive.met.length,
            missing: topper.directive.missing.length
          })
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
  const t = useText()
  return (
    <div className="space-y-4 border-t border-line pt-3">
      <p>{report.basis_note}</p>
      <div>
        <p className="text-base font-semibold">
          {t('score', { earned: report.score.practice_score, marks: report.score.marks })}
        </p>
        <p className="text-muted">{t('caveat')}</p>
        <ul className="mt-1 space-y-1">
          {report.score.components.map((c) => (
            <li key={c.kind}>
              <span className="font-medium">{c.kind}</span>:{' '}
              {c.counted
                ? t('scoreCount', { earned: c.earned, marks: c.possible })
                : t('notCounted')}{' '}
              — {c.how}
            </li>
          ))}
        </ul>
      </div>
      <table className="w-full text-left">
        <thead>
          <tr>
            <th className="py-1 pr-2">{t('counted')}</th>
            <th className="py-1 pr-2">{training.user_name}</th>
            <th className="py-1">{t('topperAnswer')}</th>
          </tr>
        </thead>
        <tbody>
          {metricRows(t, report.mine, report.topper).map(([label, a, b]) => (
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
          <h3 className="font-semibold">{t('lacks')}</h3>
          <ul className="list-disc space-y-1 pl-5">
            {report.lacks.map((lack) => (
              <li key={`${lack.kind}-${lack.text}`}>
                {lack.text}{' '}
                <span className="text-muted">
                  {t('basisCounts', { mine: lack.mine, basis: lack.basis })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h3 className="font-semibold">{t('guidance')}</h3>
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
          <h3 className="font-semibold">{t('corpus')}</h3>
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
          aria-label={t('answerLabel', { name: training.user_name })}
          className="rounded-lg bg-surface-2 p-3"
        >
          <h3 className="font-semibold">{training.user_name}</h3>
          <p className="whitespace-pre-wrap">{training.user_answer}</p>
        </section>
        <section aria-label={t('topperAnswer')} className="rounded-lg bg-surface-2 p-3">
          <h3 className="font-semibold">{training.topper_label ?? t('topperAnswer')}</h3>
          {training.topper_text ? (
            <p className="whitespace-pre-wrap">{training.topper_text}</p>
          ) : (
            <p className="text-muted">{t('noTopperText')}</p>
          )}
        </section>
      </div>
    </div>
  )
}

function ScanReview({ training, dots }: { training: Training; dots: Dot[] }): React.JSX.Element {
  const t = useText()
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState<Dot | null>(null)
  const [imageUrl, setImageUrl] = useState('')
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null)
  const [fileError, setFileError] = useState(false)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)

  const scanPage = training.scan?.pages.find((p) => p.page === page)
  const isPdf = scanPage?.kind === 'pdf'

  useEffect(() => {
    let alive = true
    api<Schemas['ScanFileOut']>('GET', `${BASE}/${training.id}/scan/${page}/file`)
      .then((file) => {
        if (!alive) return
        if (file.revision !== training.scan?.revision || file.kind !== scanPage?.kind) {
          setFileError(true)
          return
        }
        const encoded = file.content_base64
        if (
          !encoded ||
          encoded.length > Math.ceil(MAX_BYTES / 3) * 4 ||
          encoded.length % 4 !== 0 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
        ) {
          setFileError(true)
          return
        }
        if (file.kind === 'pdf' && file.media_type === 'application/pdf') {
          setPdfBytes(Uint8Array.from(atob(file.content_base64), (c) => c.charCodeAt(0)))
        } else if (
          (file.kind === 'png' && file.media_type === 'image/png') ||
          (file.kind === 'jpeg' && file.media_type === 'image/jpeg')
        ) {
          setImageUrl(`data:${file.media_type};base64,${file.content_base64}`)
        } else setFileError(true)
      })
      .catch(() => {
        if (alive) setFileError(true)
      })
    return () => {
      alive = false
    }
  }, [training.id, training.scan?.revision, page, scanPage?.kind])

  const placed = dots.filter(
    (d) =>
      d.placed &&
      !fileError &&
      d.page === page &&
      d.box &&
      scanPage !== undefined &&
      d.page_width === scanPage.width &&
      d.page_height === scanPage.height &&
      scanPage.width > 0 &&
      scanPage.height > 0 &&
      d.box.length === 4 &&
      d.box.every(Number.isFinite) &&
      d.box[0] >= 0 &&
      d.box[1] >= 0 &&
      d.box[2] > 0 &&
      d.box[3] > 0 &&
      d.box[0] + d.box[2] <= scanPage.width &&
      d.box[1] + d.box[3] <= scanPage.height
  )
  const unplaced = dots.filter((d) => !d.placed || (d.page === page && !placed.includes(d)))
  const width = scanPage?.width || natural?.width || 0
  const height = scanPage?.height || natural?.height || 0

  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t('reviewTitle')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label={t('zoomOut')}
          disabled={nextZoom(zoom, -1) === undefined}
          onClick={() => setZoom(nextZoom(zoom, -1) ?? zoom)}
        >
          −
        </Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button
          aria-label={t('zoomIn')}
          disabled={nextZoom(zoom, 1) === undefined}
          onClick={() => setZoom(nextZoom(zoom, 1) ?? zoom)}
        >
          +
        </Button>
        {(training.scan?.pages ?? []).map((p) => (
          <Button
            key={p.page}
            aria-pressed={page === p.page}
            onClick={() => {
              if (page !== p.page) {
                setImageUrl('')
                setPdfBytes(null)
                setNatural(null)
                setSelected(null)
                setFileError(false)
                setPage(p.page)
              }
            }}
          >
            {t('page', { page: p.page })}
          </Button>
        ))}
      </div>
      {fileError && <p role="status">{t('fileError')}</p>}
      {pdfBytes && isPdf && (
        <>
          <div className="max-h-[36rem] overflow-auto">
            <div style={{ width: `${zoom * 100}%` }}>
              <ScanPdf key={page} bytes={pdfBytes} page={page} />
            </div>
          </div>
          <p className="text-muted">{t('pdfNotice')}</p>
        </>
      )}
      {imageUrl && !isPdf && (
        <div className="max-h-[36rem] overflow-auto rounded-lg border border-line">
          <div className="relative" style={{ width: `${zoom * 100}%` }}>
            <img
              src={imageUrl}
              alt={t('scanImage')}
              className="block w-full"
              onError={() => setFileError(true)}
              onLoad={(e) =>
                setNatural({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight
                })
              }
            />
            {!fileError &&
              natural?.width === width &&
              natural?.height === height &&
              width > 0 &&
              height > 0 &&
              placed.map((dot, index) => (
                <button
                  key={dot.id}
                  type="button"
                  aria-label={t('reviewDot', { title: dot.title })}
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
          .filter((d) => placed.includes(d))
          .map((dot) => (
            <Button key={dot.id} onClick={() => setSelected(dot)}>
              {dot.title}
            </Button>
          ))}
        {unplaced.map((dot) => (
          <Button key={dot.id} onClick={() => setSelected(dot)}>
            {t('unplaced', { title: dot.title })}
          </Button>
        ))}
      </div>
      {selected && dots.includes(selected) && (
        <div role="status" className="rounded-lg bg-surface-2 p-3">
          <p className="font-medium">{selected.title}</p>
          <p>{selected.review}</p>
          {selected.quote && <p className="text-muted">“{selected.quote}”</p>}
          {(!selected.placed || !placed.includes(selected)) && (
            <p className="text-muted">{t('unplacedNotice')}</p>
          )}
        </div>
      )}
    </div>
  )
}

/** Render only the selected saved PDF page locally; no frame or CSP change. */
function ScanPdf({ bytes, page }: { bytes: Uint8Array; page: number }): React.JSX.Element {
  const t = useText()
  const canvas = useRef<HTMLCanvasElement>(null)
  const textLayer = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    let doc: PdfDocHandle | null = null
    void (async () => {
      try {
        doc = await pdfjsEngine.open(bytes.slice())
        if (!alive) {
          doc.destroy()
          return
        }
        const handle = await doc.getPage(page)
        if (!alive || !canvas.current || !textLayer.current) return
        await handle.render(
          canvas.current,
          textLayer.current,
          Math.min(1.5, 1000 / handle.baseWidth)
        )
        if (alive && canvas.current) {
          canvas.current.style.width = '100%'
          canvas.current.style.height = 'auto'
        }
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
      doc?.destroy()
    }
  }, [bytes, page])
  return failed ? (
    <p role="status">{t('fileError')}</p>
  ) : (
    <div>
      <canvas
        role="img"
        aria-label={t('scanImage')}
        ref={canvas}
        style={{ maxWidth: '100%', height: 'auto' }}
      />
      <div ref={textLayer} hidden />
    </div>
  )
}
