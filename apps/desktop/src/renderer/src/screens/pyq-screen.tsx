import { useCallback, useEffect, useState } from 'react'
import { useInRouterContext, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ApiError,
  getPyqPapers,
  getPyqQuestion,
  getPyqQuestions,
  importPyq,
  savePyq,
  startPyqBouncer,
  startPyqDrill,
  startPyqPractice,
  verifyPyq,
  type PyqPaper,
  type PyqImportResult,
  type PyqDrill,
  type PyqPractice,
  type PyqQuestion
} from '../api/client'
import { EmptyState } from '../components/empty-state'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { CsatPanel } from '../csat/csat-panel'
import { AttemptStrategyPanel } from '../pyq/attempt-strategy-panel'
import { BatchTagCard } from '../pyq/batch-tag-card'
import { BookletShelf } from '../pyq/booklet-shelf'
import { CandidateThemesPanel } from '../pyq/candidate-themes-panel'
import { BouncerList, BouncerMark } from '../pyq/bouncer-list'
import { DistractorNotesBrowser } from '../pyq/distractor-notes'
import { DrillPanel } from '../pyq/drill-panel'
import { FullExamPanel } from '../pyq/full-exam-panel'
import { PracticeLab } from '../pyq/lab/practice-lab'
import { PracticeInsights } from '../pyq/practice-insights'
import { PracticePanel } from '../pyq/practice-panel'
import { PrivateNotebook } from '../pyq/private-notebook'
import { PrivateMockPanel } from '../pyq/private-mock-panel'
import { AnswerKeyPanel } from '../pyq/repair/answer-key-panel'
import { RepairPanel } from '../pyq/repair/repair-panel'
import { PyqExplorer } from '../pyq/pyq-explorer'
import { SectionalPanel } from '../pyq/sectional-panel'
import { StatementCountPanel } from '../pyq/statement-count-panel'
import { SourcePanel } from '../pyq/source-panel'
import { TagPanel } from '../pyq/tag-panel'
import { ThreePassPanel } from '../pyq/three-pass-panel'
import { TrapLab } from '../pyq/trap-lab'
import {
  usePyqWorkspaceText,
  type PyqWorkspaceKey,
  type PyqWorkspaceText
} from '../i18n/screens/pyq-workspace'

function WorkspaceGroup({
  label,
  tools
}: {
  label: PyqWorkspaceKey
  tools: { label: PyqWorkspaceKey; open: () => void }[]
}): React.JSX.Element {
  const text = usePyqWorkspaceText()
  return (
    <fieldset className="min-w-0 rounded-lg border border-line px-2 pb-2">
      <legend className="mx-1 px-1 text-sm font-semibold text-fg">{text(label)}</legend>
      <div className="grid gap-0.5">
        {tools.map(({ label, open }) => (
          <Button
            key={label}
            variant="ghost"
            className="w-full justify-start px-2 py-2 text-left leading-snug hover:bg-surface-2"
            onClick={open}
          >
            {text(label)}
          </Button>
        ))}
      </div>
    </fieldset>
  )
}

const STATUS_KEYS = ['parsed', 'failed', 'reviewed', 'verified'] as const
function statusLabel(status: string, text: PyqWorkspaceText): string {
  const key = STATUS_KEYS.find((key) => key === status)
  return key ? text(key) : status
}
const paperLabel = (
  p: { phase: string; year: number; paper: string },
  text: PyqWorkspaceText
): string =>
  text('paperLabel', {
    phase:
      p.phase === 'prelims' || p.phase === 'mains'
        ? text(p.phase)
        : `${p.phase.charAt(0).toUpperCase()}${p.phase.slice(1)}`,
    year: p.year,
    paper: p.paper
  })

type WorkspaceError = { key: PyqWorkspaceKey } | { detail: string }
function serverMessage(e: unknown, fallback: PyqWorkspaceKey): WorkspaceError | null {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d ? { detail: d } : null
  }
  return { key: fallback }
}

function Editor({
  q,
  onBack,
  onChanged
}: {
  q: PyqQuestion
  onBack: () => void
  onChanged: (q: PyqQuestion) => void
}): React.JSX.Element {
  const text = usePyqWorkspaceText()
  const [stem, setStem] = useState(q.stem)
  const [options, setOptions] = useState<string[]>(
    q.options.length === 4 ? q.options : ['', '', '', '']
  )
  const [answer, setAnswer] = useState(q.answer ?? '')
  const [answerEdited, setAnswerEdited] = useState(false)

  const clearAnswerForEdit = (): void => {
    setAnswer('')
    setAnswerEdited(false)
  }
  const [error, setError] = useState<WorkspaceError | null>(null)
  const [note, setNote] = useState<'saved' | 'markedVerified' | null>(null)

  const save = async (): Promise<PyqQuestion | null> => {
    try {
      const saved = await savePyq(q.id, { stem, options, ...(answerEdited ? { answer } : {}) })
      setAnswer(saved.answer ?? '')
      setAnswerEdited(false)
      onChanged(saved)
      setError(null)
      setNote('saved')
      return saved
    } catch (e) {
      setError(serverMessage(e, 'saveFailed'))
      return null
    }
  }
  const verify = async (): Promise<void> => {
    if (!(await save())) return
    try {
      onChanged(await verifyPyq(q.id))
      setNote('markedVerified')
    } catch (e) {
      setNote(null)
      setError(serverMessage(e, 'verifyFailed'))
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <Button onClick={onBack}>{text('backQuestions')}</Button>
        <h2 className="text-xl font-semibold">
          {text('editorHeading', {
            paper: paperLabel(q, text),
            number: q.number,
            status: statusLabel(q.status, text)
          })}
        </h2>
      </header>
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </div>
      )}
      {note && (
        <p role="status" className="text-sm text-muted">
          {text(note)}
        </p>
      )}
      {q.raw_text && (
        <div>
          <p className="text-sm font-semibold">{text('rawText')}</p>
          <pre className="whitespace-pre-wrap rounded-lg border border-line p-2 text-sm text-muted">
            {q.raw_text}
          </pre>
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm">
        {text('questionText')}
        <textarea
          aria-label={text('questionText')}
          value={stem}
          onChange={(e) => {
            setStem(e.target.value)
            clearAnswerForEdit()
          }}
          rows={6}
          className="rounded-lg border border-line bg-app-bg p-2"
        />
      </label>
      {options.map((o, i) => (
        <label key={i} className="flex flex-col gap-1 text-sm">
          {text('option', { letter: String.fromCharCode(97 + i) })}
          <input
            aria-label={text('option', { letter: String.fromCharCode(97 + i) })}
            value={o}
            onChange={(e) => {
              setOptions(options.map((x, j) => (j === i ? e.target.value : x)))
              clearAnswerForEdit()
            }}
            className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
      ))}
      <label className="flex flex-col gap-1 text-sm">
        {text('answer')}
        <select
          aria-label={text('answer')}
          value={answer}
          onChange={(e) => {
            setAnswer(e.target.value)
            setAnswerEdited(true)
          }}
          className="min-h-10 w-40 rounded-lg border border-line bg-app-bg px-3"
        >
          <option value="">{text('unknown')}</option>
          {['a', 'b', 'c', 'd'].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">
        {text('answerNote')}
        {q.answer_source !== 'none' && ` ${text('answerSource', { source: q.answer_source })}`}
        {q.answer_source === 'none' && ` ${text('answerUnscored')}`}
        {q.suggested_answer && ` ${text('answerSuggestion')}`}
      </p>
      <p className="text-xs text-muted">
        {text('source', { source: q.source_url ?? text('sourceUnknown') })}
      </p>
      <TagPanel q={q} />
      {q.status === 'verified' &&
        q.stem === stem.trim() &&
        q.options.every((o, i) => o === options[i]?.trim()) && (
          <>
            {!answerEdited && q.phase === 'prelims' && q.paper === 'gs-paper-1' && (
              <BouncerMark questionId={q.id} />
            )}
            <SourcePanel questionId={q.id} />
          </>
        )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void save()}>
          {text('save')}
        </Button>
        <Button onClick={() => void verify()}>{text('markVerified')}</Button>
      </div>
    </section>
  )
}

type PyqScreenProps = {
  originalQuestionId?: string
  originalRevision?: string
  onBackFromOriginal?: () => void
}

/** Router-safe wrapper: the NCERT reader deep-links /pyq?labQuestion=<id>. */
export function PyqScreen(props: PyqScreenProps = {}): React.JSX.Element {
  const inRouter = useInRouterContext()
  return inRouter ? <RoutedPyqScreen {...props} /> : <PyqScreenInner {...props} />
}

function RoutedPyqScreen(props: PyqScreenProps): React.JSX.Element {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  return (
    <PyqScreenInner
      {...props}
      labQuestionId={searchParams.get('labQuestion') ?? undefined}
      initialLabOpen={searchParams.get('lab') === '1'}
      onClearLabQuestion={() => navigate('/pyq')}
    />
  )
}

function PyqScreenInner({
  originalQuestionId,
  originalRevision,
  onBackFromOriginal,
  labQuestionId,
  initialLabOpen,
  onClearLabQuestion
}: PyqScreenProps & {
  labQuestionId?: string
  /** Bundled NCERT-tags deep link (/pyq?lab=1): open Lab question practice. */
  initialLabOpen?: boolean
  onClearLabQuestion?: () => void
} = {}): React.JSX.Element {
  const text = usePyqWorkspaceText()
  const [papers, setPapers] = useState<PyqPaper[] | null>(null)
  const [error, setError] = useState<WorkspaceError | null>(null)
  const [notice, setNotice] = useState<PyqImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<PyqPaper | null>(null)
  const [status, setStatus] = useState('')
  const [questions, setQuestions] = useState<PyqQuestion[]>([])
  const [editing, setEditing] = useState<PyqQuestion | null>(null)
  const [notebook, setNotebook] = useState<{ questionId?: string } | null>(null)
  const [distractorNotesOpen, setDistractorNotesOpen] = useState(false)
  const [bookletsOpen, setBookletsOpen] = useState(false)
  const [repairOpen, setRepairOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [labOpen, setLabOpen] = useState(Boolean(initialLabOpen))
  const [privateMockOpen, setPrivateMockOpen] = useState(false)
  const [explorerOpen, setExplorerOpen] = useState(false)
  const [candidatesOpen, setCandidatesOpen] = useState(false)
  const [openingOriginal, setOpeningOriginal] = useState(Boolean(originalQuestionId))
  const [originalError, setOriginalError] = useState<WorkspaceError | null>(null)
  const [practice, setPractice] = useState<PyqPractice | null>(null)
  const [drill, setDrill] = useState<PyqDrill | null>(null)
  const [trapsOpen, setTrapsOpen] = useState(false)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const [sectionalOpen, setSectionalOpen] = useState(false)
  const [fullExamOpen, setFullExamOpen] = useState(false)
  const [bouncersOpen, setBouncersOpen] = useState(false)
  const [csatOpen, setCsatOpen] = useState(false)
  const [strategyOpen, setStrategyOpen] = useState(false)
  const [threePass, setThreePass] = useState<{ questionId: string; baselineId?: string } | null>(
    null
  )
  const [statementOpen, setStatementOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    if (!originalQuestionId) return
    let alive = true
    getPyqQuestion(originalQuestionId, originalRevision)
      .then((q) => alive && setEditing(q))
      .catch((e) => alive && setOriginalError(serverMessage(e, 'openFailed')))
      .finally(() => alive && setOpeningOriginal(false))
    return () => {
      alive = false
    }
  }, [originalQuestionId, originalRevision])

  useEffect(() => {
    if (originalQuestionId) return
    let alive = true
    getPyqPapers()
      .then((p) => alive && setPapers(p))
      .catch(() => alive && setError({ key: 'corpusFailed' }))
    return () => {
      alive = false
    }
  }, [originalQuestionId, reloads])

  useEffect(() => {
    if (!open) return
    let alive = true
    getPyqQuestions(open.phase, open.year, open.paper, status || undefined)
      .then((qs) => alive && setQuestions(qs))
      .catch(() => alive && setError({ key: 'questionsFailed' }))
    return () => {
      alive = false
    }
  }, [open, status, reloads])

  const runImport = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await importPyq()
      setNotice(r)
      setReloads((n) => n + 1)
    } catch (e) {
      setError(serverMessage(e, 'importFailed'))
    } finally {
      setBusy(false)
    }
  }, [])

  async function start(id: string): Promise<void> {
    setStarting(true)
    setError(null)
    try {
      setPractice(await startPyqPractice(id))
    } catch (e) {
      setError(serverMessage(e, 'practiceFailed'))
    } finally {
      setStarting(false)
    }
  }

  async function startDrill(id: string): Promise<void> {
    setStarting(true)
    setError(null)
    try {
      setDrill(await startPyqDrill(id))
    } catch (e) {
      setError(serverMessage(e, 'drillFailed'))
    } finally {
      setStarting(false)
    }
  }

  if (notebook)
    return (
      <PrivateNotebook initialQuestionId={notebook.questionId} onBack={() => setNotebook(null)} />
    )
  if (distractorNotesOpen)
    return <DistractorNotesBrowser onBack={() => setDistractorNotesOpen(false)} />
  if (candidatesOpen) return <CandidateThemesPanel onBack={() => setCandidatesOpen(false)} />
  if (trapsOpen) return <TrapLab onBack={() => setTrapsOpen(false)} />
  if (explorerOpen)
    return (
      <PyqExplorer
        onBack={() => setExplorerOpen(false)}
        onMockStarted={() => {
          setExplorerOpen(false)
          setSectionalOpen(true)
        }}
      />
    )
  if (repairOpen || keysOpen) {
    const back = (): void => {
      setRepairOpen(false)
      setKeysOpen(false)
      setReloads((n) => n + 1)
    }
    return repairOpen ? <RepairPanel onBack={back} /> : <AnswerKeyPanel onBack={back} />
  }
  if (labOpen || labQuestionId)
    return (
      <PracticeLab
        key={labQuestionId ?? (initialLabOpen ? 'lab-tags' : 'lab')}
        initialQuestionId={labQuestionId}
        initialView={initialLabOpen && !labQuestionId ? 'Practice' : undefined}
        onBack={() => {
          setLabOpen(false)
          if (labQuestionId || initialLabOpen) onClearLabQuestion?.()
        }}
      />
    )
  if (bookletsOpen) return <BookletShelf onBack={() => setBookletsOpen(false)} />
  if (privateMockOpen) return <PrivateMockPanel onBack={() => setPrivateMockOpen(false)} />
  if (insightsOpen) return <PracticeInsights onBack={() => setInsightsOpen(false)} />
  if (sectionalOpen) return <SectionalPanel onBack={() => setSectionalOpen(false)} />
  if (fullExamOpen) return <FullExamPanel onBack={() => setFullExamOpen(false)} />
  if (statementOpen) return <StatementCountPanel onBack={() => setStatementOpen(false)} />
  if (threePass)
    return (
      <ThreePassPanel key={threePass.questionId} {...threePass} onBack={() => setThreePass(null)} />
    )
  if (strategyOpen) return <AttemptStrategyPanel onBack={() => setStrategyOpen(false)} />
  if (csatOpen) return <CsatPanel onBack={() => setCsatOpen(false)} />
  if (bouncersOpen) {
    return (
      <BouncerList
        onBack={() => setBouncersOpen(false)}
        onPractise={async (id) => {
          setPractice(await startPyqBouncer(id))
          setBouncersOpen(false)
        }}
        onOpen={async (id) => {
          setEditing(await getPyqQuestion(id))
          setBouncersOpen(false)
        }}
      />
    )
  }

  if (drill)
    return <DrillPanel key={drill.drill_id} initial={drill} onBack={() => setDrill(null)} />

  if (practice)
    return (
      <PracticePanel
        key={practice.attempt_id}
        attempt={practice}
        onThreePass={(receipt) => {
          setPractice(null)
          setThreePass({ questionId: receipt.question_id, baselineId: receipt.attempt_id })
        }}
        onBack={() => setPractice(null)}
      />
    )

  if (openingOriginal) return <p role="status">{text('opening')}</p>
  if (originalError) {
    return (
      <Card className="max-w-xl">
        <p role="alert" className="mb-3 text-danger">
          {'detail' in originalError ? originalError.detail : text(originalError.key)}
        </p>
        <Button onClick={onBackFromOriginal}>{text('backPyq')}</Button>
      </Card>
    )
  }

  if (editing)
    return (
      <Editor
        key={editing.id}
        q={editing}
        onBack={() => {
          if (originalQuestionId && onBackFromOriginal) {
            onBackFromOriginal()
            return
          }
          setEditing(null)
          setReloads((n) => n + 1)
        }}
        onChanged={setEditing}
      />
    )

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header className="@container grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{text('heading')}</h1>
            <p className="mt-1 text-muted">{text('description')}</p>
          </div>
          {papers && papers.length > 0 && !open && (
            <Button onClick={() => void runImport()} disabled={busy}>
              {text('importDataset')}
            </Button>
          )}
        </div>
        <div className="grid gap-2 @min-[36rem]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
          <WorkspaceGroup
            label="explore"
            tools={[
              { label: 'explorePast', open: () => setExplorerOpen(true) },
              { label: 'themes', open: () => setCandidatesOpen(true) },
              { label: 'booklet', open: () => setBookletsOpen(true) },
              { label: 'repair', open: () => setRepairOpen(true) },
              { label: 'key', open: () => setKeysOpen(true) }
            ]}
          />
          <WorkspaceGroup
            label="practiceGroup"
            tools={[
              { label: 'practiceLab', open: () => setLabOpen(true) },
              { label: 'privateMock', open: () => setPrivateMockOpen(true) },
              { label: 'sectional', open: () => setSectionalOpen(true) },
              { label: 'fullMock', open: () => setFullExamOpen(true) },
              { label: 'statement', open: () => setStatementOpen(true) },
              { label: 'csat', open: () => setCsatOpen(true) }
            ]}
          />
          <WorkspaceGroup
            label="analysis"
            tools={[
              { label: 'trap', open: () => setTrapsOpen(true) },
              { label: 'bouncer', open: () => setBouncersOpen(true) },
              { label: 'strategy', open: () => setStrategyOpen(true) },
              { label: 'insights', open: () => setInsightsOpen(true) }
            ]}
          />
        </div>
      </header>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setNotebook({})}>{text('notebook')}</Button>
        <Button onClick={() => setDistractorNotesOpen(true)}>{text('distractor')}</Button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-line p-3 text-sm">
          {text('imported', {
            questions: notice.questions,
            files: notice.files,
            kept: notice.kept_owner_edits
          })}
          {!!notice.edition_conflicts &&
            ` ${text('editionConflict', { n: notice.edition_conflicts })}`}
        </p>
      )}

      {papers && papers.length === 0 && (
        <EmptyState
          title={text('emptyTitle')}
          body={text('emptyBody')}
          action={
            <Button variant="primary" onClick={() => void runImport()} disabled={busy}>
              {text('importPyqs')}
            </Button>
          }
        />
      )}

      {papers && papers.length > 0 && !open && (
        <Card>
          <ul className="flex flex-col">
            {papers.map((p) => (
              <li
                key={`${p.phase}-${p.year}-${p.paper}`}
                aria-label={paperLabel(p, text)}
                className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-0"
              >
                <div>
                  <span className="font-semibold">{paperLabel(p, text)}</span>
                  <span className="ml-3 text-sm text-muted">
                    {text('paperCounts', {
                      parsed: p.parsed,
                      failed: p.failed,
                      reviewed: p.reviewed,
                      verified: p.verified
                    })}
                  </span>
                </div>
                <Button
                  aria-label={text('reviewPaper', { paper: paperLabel(p, text) })}
                  onClick={() => setOpen(p)}
                >
                  {text('review')}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {papers && papers.length > 0 && !open && <BatchTagCard />}

      {open && (
        <Card className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <Button onClick={() => setOpen(null)}>{text('backPapers')}</Button>
            <h2 className="text-xl font-semibold">{paperLabel(open, text)}</h2>
            <label className="ml-auto flex items-center gap-2 text-sm">
              {text('status')}
              <select
                aria-label={text('status')}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              >
                <option value="">{text('all')}</option>
                {STATUS_KEYS.map((v) => (
                  <option key={v} value={v}>
                    {text(v)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ul className="flex flex-col">
            {questions.map((q) => (
              <li
                key={q.id}
                className="flex items-center justify-between gap-4 border-b border-line py-2 last:border-0"
              >
                <div className="min-w-0">
                  <span className="font-semibold">
                    {text('questionNumber', { number: q.number })}
                  </span>
                  <span className="ml-2 rounded border border-line px-1.5 text-xs">
                    {statusLabel(q.status, text)}
                  </span>
                  <p className="truncate text-sm text-muted">{q.stem || text('notParsed')}</p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                  {q.phase === 'prelims' &&
                    q.status !== 'failed' &&
                    q.stem.trim() &&
                    q.options.length === 4 &&
                    q.options.every((option) => option.trim()) && (
                      <>
                        <Button
                          aria-label={text('practiseQuestion', { number: q.number })}
                          disabled={starting}
                          onClick={() => void start(q.id)}
                        >
                          {text('practise')}
                        </Button>
                        {q.paper === 'gs-paper-1' && (
                          <Button
                            aria-label={text('drillQuestion', { number: q.number })}
                            disabled={starting}
                            onClick={() => void startDrill(q.id)}
                          >
                            {text('drill')}
                          </Button>
                        )}
                      </>
                    )}
                  {q.phase === 'prelims' && q.paper === 'gs-paper-1' && (
                    <Button
                      aria-label={text('threePassQuestion', { number: q.number })}
                      onClick={() => setThreePass({ questionId: q.id })}
                    >
                      {text('threePass')}
                    </Button>
                  )}
                  <Button
                    aria-label={text('bookmarkQuestion', { number: q.number })}
                    onClick={() => setNotebook({ questionId: q.id })}
                  >
                    {text('bookmark')}
                  </Button>
                  <Button
                    aria-label={text('openQuestion', { number: q.number })}
                    onClick={() => setEditing(q)}
                  >
                    {text('open')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  )
}
