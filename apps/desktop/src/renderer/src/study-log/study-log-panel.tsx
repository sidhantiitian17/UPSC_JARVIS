import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useLocale } from '../i18n/locale-context'
import { STUDY_LOG_MESSAGES, type StudyLogMessageKey } from '../i18n/screens/study-log'
import { screenText } from '../i18n/screens/types'
import { SessionFlashcardsPanel } from '../gate/session-flashcards-panel'
import { qualityLabel, qualityReason } from './quality-text'
import { problemDetail, type LogEntry, type StudyLog, type StudyLogCsv } from './session-api'
import { TopicPicker } from './topic-picker'

const PAGE = 25
const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

const RESULT_KEYS: Record<LogEntry['result'], StudyLogMessageKey> = {
  passed: 'resultPassed',
  not_passed: 'resultNotPassed',
  practice_only: 'resultPracticeOnly',
  gate_waiting: 'resultGateWaiting',
  gate_skipped: 'resultGateSkipped',
  cancelled: 'resultCancelled',
  running: 'resultRunning'
}

type Filter = {
  document_id: string
  node_id: string
  result: string
  first_day: string
  last_day: string
}
const EVERYTHING: Filter = {
  document_id: '',
  node_id: '',
  result: '',
  first_day: '',
  last_day: ''
}

function queryOf(filter: Filter, more: Record<string, string> = {}): string {
  const set = Object.entries({ ...filter, ...more }).filter(([, value]) => value)
  const query = new URLSearchParams(set).toString()
  return query && `?${query}`
}

function download(csv: string): void {
  // The byte order mark lets Excel read Hindi titles.
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'study-log.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Opens on request, so the library stays the first thing on the Study screen. */
export function StudyLogPanel(): React.JSX.Element {
  const { locale } = useLocale()
  const { privacyRevision } = useGate()
  const [open, setOpen] = useState(false)
  const ts = (key: StudyLogMessageKey, vars?: Record<string, string | number>): string =>
    screenText(STUDY_LOG_MESSAGES, locale, key, vars)
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{ts('heading')}</h2>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? ts('hideLog') : ts('showLog')}
        </Button>
      </div>
      {open && <Log key={privacyRevision} />}
    </Card>
  )
}

function Log(): React.JSX.Element {
  const { locale } = useLocale()
  const ts = (key: StudyLogMessageKey, vars?: Record<string, string | number>): string =>
    screenText(STUDY_LOG_MESSAGES, locale, key, vars)
  const { gateRevision } = useGate()
  const [filter, setFilter] = useState(EVERYTHING)
  const [offset, setOffset] = useState(0)
  const [log, setLog] = useState<StudyLog | null>(null)
  const [error, setError] = useState<{ detail?: string } | null>(null)
  const [noteCount, setNoteCount] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [retagging, setRetagging] = useState<number | null>(null)
  const [flashcards, setFlashcards] = useState<number | null>(null)
  const latest = useRef(0)

  const pages = (s: LogEntry): string => {
    if (s.start_page === null) return ts('pagesUnavailable')
    if (s.end_page === null) return ts('pagesFrom', { page: s.start_page })
    return s.start_page === s.end_page ? `${s.start_page}` : `${s.start_page}–${s.end_page}`
  }

  const result = (s: LogEntry): string => {
    const score = s.gate_total === null ? '' : ` (${s.gate_correct}/${s.gate_total})`
    return `${ts(RESULT_KEYS[s.result])}${score}`
  }

  const load = useCallback(async (): Promise<void> => {
    const mine = ++latest.current
    try {
      const query = queryOf(filter, { limit: String(PAGE), offset: String(offset) })
      const found = await api<StudyLog>('GET', `/sessions${query}`)
      if (mine !== latest.current) return
      setLog(found)
      setError(null)
    } catch (e) {
      if (mine === latest.current) setError({ detail: problemDetail(e) })
    }
  }, [filter, offset])
  useEffect(() => {
    void load()
    return () => {
      latest.current += 1
    }
  }, [load, gateRevision])

  const choose = (part: Partial<Filter>): void => {
    setFilter((old) => ({ ...old, ...part }))
    setOffset(0)
    setNoteCount(null)
    setRetagging(null)
    setFlashcards(null)
  }
  const exportCsv = async (): Promise<void> => {
    setExporting(true)
    setNoteCount(null)
    try {
      const file = await api<StudyLogCsv>('GET', `/sessions/export${queryOf(filter)}`)
      download(file.csv)
      setNoteCount(file.sessions)
      setError(null)
    } catch (e) {
      setError({ detail: problemDetail(e) })
    } finally {
      setExporting(false)
    }
  }

  const select = (
    label: string,
    key: 'document_id' | 'node_id' | 'result',
    options: [string, string][]
  ): React.JSX.Element => (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      <select
        value={filter[key]}
        onChange={(e) => choose({ [key]: e.target.value })}
        className="min-h-10 max-w-60 rounded-lg border border-line bg-app-bg px-2 font-normal"
      >
        <option value="">{ts('allOption')}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
  const day = (label: string, key: 'first_day' | 'last_day'): React.JSX.Element => (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      <input
        type="date"
        value={filter[key]}
        onChange={(e) => choose({ [key]: e.target.value })}
        className="min-h-10 rounded-lg border border-line bg-app-bg px-2 font-normal"
      />
    </label>
  )

  const filtered = Object.values(filter).some(Boolean)
  const formula = log?.sessions[0]?.quality.formula
  return (
    <>
      <div role="group" aria-label={ts('filterAria')} className="flex flex-wrap items-end gap-3">
        {select(
          ts('filterBook'),
          'document_id',
          log?.books.map((b) => [String(b.id), b.title]) ?? []
        )}
        {select(ts('filterTopic'), 'node_id', log?.topics.map((t) => [t.id, t.title]) ?? [])}
        {select(
          ts('filterResult'),
          'result',
          Object.entries(RESULT_KEYS).map(([k, msgKey]) => [k, ts(msgKey)])
        )}
        {day(ts('filterFrom'), 'first_day')}
        {day(ts('filterTo'), 'last_day')}
        {filtered && (
          <Button variant="ghost" onClick={() => choose(EVERYTHING)}>
            {ts('clearFilters')}
          </Button>
        )}
        <Button disabled={exporting || !log?.total} onClick={() => void exportCsv()}>
          {ts('exportCsv')}
        </Button>
      </div>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {error.detail ?? ts('problemFallback')}
          </p>
          <Button onClick={() => void load()}>{ts('tryAgain')}</Button>
        </div>
      )}
      {noteCount !== null && (
        <p role="status" className="text-sm">
          {noteCount === 1
            ? ts('exportNoteSingle', { count: noteCount })
            : ts('exportNotePlural', { count: noteCount })}
        </p>
      )}
      {!log && !error && <p role="status">{ts('loading')}</p>}
      {log && log.total === 0 && (
        <p className="text-sm text-muted">{filtered ? ts('emptyFiltered') : ts('emptyAll')}</p>
      )}
      {log && log.sessions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{ts('caption')}</caption>
            <thead className="text-muted">
              <tr>
                {(
                  [
                    'colDate',
                    'colBook',
                    'colPages',
                    'colTopics',
                    'colMinutes',
                    'colResult',
                    'colQuality'
                  ] as StudyLogMessageKey[]
                ).map((h) => (
                  <th key={h} scope="col" className="p-2 font-semibold">
                    {ts(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log.sessions.map((s) => (
                <Fragment key={s.id}>
                  <tr className="border-t border-line align-top">
                    <td className="p-2 whitespace-nowrap">{when.format(new Date(s.started_at))}</td>
                    <td className="min-w-40 p-2 wrap-anywhere">{s.document_title}</td>
                    <td className="p-2 whitespace-nowrap">{pages(s)}</td>
                    <td className="p-2">
                      <p>{s.topics.map((t) => t.title).join(', ') || ts('noTopic')}</p>
                      {s.can_retag && retagging !== s.id && (
                        <button
                          type="button"
                          className="min-h-6 text-accent underline"
                          aria-label={ts('changeTopicsAria', {
                            title: s.document_title,
                            date: when.format(new Date(s.started_at))
                          })}
                          onClick={() => setRetagging(s.id)}
                        >
                          {ts('changeTopics')}
                        </button>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">{Math.round(s.focused_seconds / 60)}</td>
                    <td className="p-2">
                      {result(s)}
                      {['passed', 'not_passed', 'practice_only'].includes(s.result) && (
                        <button
                          type="button"
                          className="block min-h-6 text-accent underline"
                          aria-expanded={flashcards === s.id}
                          aria-label={`Flashcards of ${s.document_title}, ${when.format(new Date(s.started_at))}`}
                          onClick={() => setFlashcards(flashcards === s.id ? null : s.id)}
                        >
                          Flashcards
                        </button>
                      )}
                    </td>
                    <td className="min-w-48 p-2">
                      {qualityLabel(s.quality, locale)}
                      {s.quality.status !== 'not_recorded' && (
                        <p className="text-muted">{qualityReason(s.quality, locale)}</p>
                      )}
                    </td>
                  </tr>
                  {flashcards === s.id && (
                    <tr>
                      <td colSpan={7} className="p-2">
                        <SessionFlashcardsPanel sessionId={s.id} />
                      </td>
                    </tr>
                  )}
                  {retagging === s.id && (
                    <tr>
                      <td colSpan={7} className="p-2">
                        <TopicPicker
                          session={s}
                          onClose={() => setRetagging(null)}
                          onSaved={() => {
                            setRetagging(null)
                            void load()
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {log && log.total > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button
            disabled={offset === 0}
            onClick={() => {
              setRetagging(null)
              setFlashcards(null)
              setOffset(Math.max(0, offset - PAGE))
            }}
          >
            {ts('newer')}
          </Button>
          <span aria-live="polite">
            {log.sessions.length > 0
              ? ts('rangeText', {
                  start: offset + 1,
                  end: offset + log.sessions.length,
                  total: log.total
                })
              : ts('emptyPageText', { total: log.total })}
          </span>
          <Button
            disabled={offset + PAGE >= log.total}
            onClick={() => {
              setRetagging(null)
              setFlashcards(null)
              setOffset(offset + PAGE)
            }}
          >
            {ts('older')}
          </Button>
        </div>
      )}
      {formula && <p className="text-sm text-muted">{ts('formulaNote', { formula })}</p>}
    </>
  )
}
