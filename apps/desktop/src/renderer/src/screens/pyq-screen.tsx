import { useCallback, useEffect, useState } from 'react'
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
import { SCREEN_META } from '../screens'

function WorkspaceGroup({
  label,
  tools
}: {
  label: string
  tools: { label: string; open: () => void }[]
}): React.JSX.Element {
  return (
    <fieldset className="min-w-0 rounded-lg border border-line px-2 pb-2">
      <legend className="mx-1 px-1 text-sm font-semibold text-fg">{label}</legend>
      <div className="grid gap-0.5">
        {tools.map(({ label, open }) => (
          <Button
            key={label}
            variant="ghost"
            className="w-full justify-start px-2 py-2 text-left leading-snug hover:bg-surface-2"
            onClick={open}
          >
            {label}
          </Button>
        ))}
      </div>
    </fieldset>
  )
}

const STATUS_LABEL: Record<string, string> = {
  parsed: 'Parsed',
  failed: 'Failed',
  reviewed: 'Reviewed',
  verified: 'Verified'
}
const paperLabel = (p: { phase: string; year: number; paper: string }): string =>
  `${p.phase.charAt(0).toUpperCase()}${p.phase.slice(1)} ${p.year} ${p.paper}`

function serverMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d
  }
  return fallback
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
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const save = async (): Promise<PyqQuestion | null> => {
    try {
      const saved = await savePyq(q.id, { stem, options, ...(answerEdited ? { answer } : {}) })
      setAnswer(saved.answer ?? '')
      setAnswerEdited(false)
      onChanged(saved)
      setError(null)
      setNote('Saved.')
      return saved
    } catch (e) {
      setError(serverMessage(e, 'Could not save. Is the local service running?'))
      return null
    }
  }
  const verify = async (): Promise<void> => {
    if (!(await save())) return
    try {
      onChanged(await verifyPyq(q.id))
      setNote('Marked verified.')
    } catch (e) {
      setNote(null)
      setError(serverMessage(e, 'Could not verify.'))
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <Button onClick={onBack}>Back to questions</Button>
        <h2 className="text-xl font-semibold">
          {paperLabel(q)} · Q{q.number} · {STATUS_LABEL[q.status] ?? q.status}
        </h2>
      </header>
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {error}
        </div>
      )}
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      {q.raw_text && (
        <div>
          <p className="text-sm font-semibold">Raw text from the PDF (read-only)</p>
          <pre className="whitespace-pre-wrap rounded-lg border border-line p-2 text-sm text-muted">
            {q.raw_text}
          </pre>
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Question text
        <textarea
          aria-label="Question text"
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
          Option {String.fromCharCode(97 + i)}
          <input
            aria-label={`Option ${String.fromCharCode(97 + i)}`}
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
        Answer
        <select
          aria-label="Answer"
          value={answer}
          onChange={(e) => {
            setAnswer(e.target.value)
            setAnswerEdited(true)
          }}
          className="min-h-10 w-40 rounded-lg border border-line bg-app-bg px-3"
        >
          <option value="">Unknown</option>
          {['a', 'b', 'c', 'd'].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">
        An answer is stored only from the official key or from you. No AI ever fills it.
        {q.answer_source !== 'none' && ` Current source: ${q.answer_source}.`}
        {q.answer_source === 'none' && ' Unscored until an answer is reviewed.'}
        {q.suggested_answer && ' Imported suggestions are unverified.'}
      </p>
      <p className="text-xs text-muted">Source: {q.source_url ?? 'unknown'}</p>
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
          Save
        </Button>
        <Button onClick={() => void verify()}>Mark verified</Button>
      </div>
    </section>
  )
}

export function PyqScreen({
  originalQuestionId,
  originalRevision,
  onBackFromOriginal
}: {
  originalQuestionId?: string
  originalRevision?: string
  onBackFromOriginal?: () => void
} = {}): React.JSX.Element {
  const m = SCREEN_META.pyq
  const [papers, setPapers] = useState<PyqPaper[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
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
  const [labOpen, setLabOpen] = useState(false)
  const [privateMockOpen, setPrivateMockOpen] = useState(false)
  const [explorerOpen, setExplorerOpen] = useState(false)
  const [candidatesOpen, setCandidatesOpen] = useState(false)
  const [openingOriginal, setOpeningOriginal] = useState(Boolean(originalQuestionId))
  const [originalError, setOriginalError] = useState<string | null>(null)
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
      .catch((e) => alive && setOriginalError(serverMessage(e, 'Could not open the original PYQ.')))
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
      .catch(
        () => alive && setError('Could not load the PYQ corpus. Is the local service running?')
      )
    return () => {
      alive = false
    }
  }, [originalQuestionId, reloads])

  useEffect(() => {
    if (!open) return
    let alive = true
    getPyqQuestions(open.phase, open.year, open.paper, status || undefined)
      .then((qs) => alive && setQuestions(qs))
      .catch(() => alive && setError('Could not load the questions.'))
    return () => {
      alive = false
    }
  }, [open, status, reloads])

  const runImport = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await importPyq()
      setNotice(
        `Imported ${r.questions} questions from ${r.files} files (${r.kept_owner_edits} of yours kept as they were).` +
          (r.edition_conflicts
            ? ` ${r.edition_conflicts} source edition conflicts need review; old records were kept.`
            : '')
      )
      setReloads((n) => n + 1)
    } catch (e) {
      setError(serverMessage(e, 'Import failed.'))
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
      setError(serverMessage(e, 'Could not start practice. Is the local service running?'))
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
      setError(serverMessage(e, 'Could not open your drill. Is the local service running?'))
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
  if (labOpen) return <PracticeLab onBack={() => setLabOpen(false)} />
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

  if (openingOriginal) return <p role="status">Opening original PYQ…</p>
  if (originalError) {
    return (
      <Card className="max-w-xl">
        <p role="alert" className="mb-3 text-danger">
          {originalError}
        </p>
        <Button onClick={onBackFromOriginal}>Back to PYQ Lab</Button>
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
            <h1 className="text-3xl font-semibold tracking-tight">{m.label}</h1>
            <p className="mt-1 text-muted">{m.description}</p>
          </div>
          {papers && papers.length > 0 && !open && (
            <Button onClick={() => void runImport()} disabled={busy}>
              Import dataset
            </Button>
          )}
        </div>
        <div className="grid gap-2 @min-[36rem]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
          <WorkspaceGroup
            label="Explore"
            tools={[
              { label: 'Explore past questions', open: () => setExplorerOpen(true) },
              { label: 'Retrospective candidate themes', open: () => setCandidatesOpen(true) },
              { label: 'Original booklet checker', open: () => setBookletsOpen(true) },
              { label: 'Repair queue', open: () => setRepairOpen(true) },
              { label: 'Official answer key', open: () => setKeysOpen(true) }
            ]}
          />
          <WorkspaceGroup
            label="Practice"
            tools={[
              { label: 'Practice lab & original papers', open: () => setLabOpen(true) },
              { label: 'Private custom mock', open: () => setPrivateMockOpen(true) },
              { label: 'Sectional mini-mock', open: () => setSectionalOpen(true) },
              { label: 'Full Prelims mock', open: () => setFullExamOpen(true) },
              { label: 'Statement count trainer', open: () => setStatementOpen(true) },
              { label: 'CSAT numeracy, reasoning & reading', open: () => setCsatOpen(true) }
            ]}
          />
          <WorkspaceGroup
            label="Analysis"
            tools={[
              { label: 'Trap Lab', open: () => setTrapsOpen(true) },
              { label: 'Bouncer set', open: () => setBouncersOpen(true) },
              { label: 'Attempt strategy', open: () => setStrategyOpen(true) },
              { label: 'Practice Insights', open: () => setInsightsOpen(true) }
            ]}
          />
        </div>
      </header>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setNotebook({})}>Private PYQ notebook</Button>
        <Button onClick={() => setDistractorNotesOpen(true)}>My distractor notes</Button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-line p-3 text-sm">
          {notice}
        </p>
      )}

      {papers && papers.length === 0 && (
        <EmptyState
          title={m.emptyTitle}
          body={m.emptyBody}
          action={
            <Button variant="primary" onClick={() => void runImport()} disabled={busy}>
              {m.primaryAction}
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
                aria-label={paperLabel(p)}
                className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-0"
              >
                <div>
                  <span className="font-semibold">{paperLabel(p)}</span>
                  <span className="ml-3 text-sm text-muted">
                    {p.parsed} parsed · {p.failed} failed · {p.reviewed} reviewed · {p.verified}{' '}
                    verified
                  </span>
                </div>
                <Button aria-label={`Review ${paperLabel(p)}`} onClick={() => setOpen(p)}>
                  Review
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
            <Button onClick={() => setOpen(null)}>Back to papers</Button>
            <h2 className="text-xl font-semibold">{paperLabel(open)}</h2>
            <label className="ml-auto flex items-center gap-2 text-sm">
              Status
              <select
                aria-label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              >
                <option value="">All</option>
                {Object.entries(STATUS_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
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
                  <span className="font-semibold">Q{q.number}</span>
                  <span className="ml-2 rounded border border-line px-1.5 text-xs">
                    {STATUS_LABEL[q.status] ?? q.status}
                  </span>
                  <p className="truncate text-sm text-muted">
                    {q.stem || '(text not parsed: open to fix it)'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                  {q.phase === 'prelims' &&
                    q.status !== 'failed' &&
                    q.stem.trim() &&
                    q.options.length === 4 &&
                    q.options.every((option) => option.trim()) && (
                      <>
                        <Button
                          aria-label={`Practise question ${q.number}`}
                          disabled={starting}
                          onClick={() => void start(q.id)}
                        >
                          Practise
                        </Button>
                        {q.paper === 'gs-paper-1' && (
                          <Button
                            aria-label={`9-minute drill question ${q.number}`}
                            disabled={starting}
                            onClick={() => void startDrill(q.id)}
                          >
                            9-minute drill
                          </Button>
                        )}
                      </>
                    )}
                  {q.phase === 'prelims' && q.paper === 'gs-paper-1' && (
                    <Button
                      aria-label={`Three-pass plan question ${q.number}`}
                      onClick={() => setThreePass({ questionId: q.id })}
                    >
                      Three-pass plan
                    </Button>
                  )}
                  <Button
                    aria-label={`Bookmark question ${q.number}`}
                    onClick={() => setNotebook({ questionId: q.id })}
                  >
                    Bookmark
                  </Button>
                  <Button aria-label={`Open question ${q.number}`} onClick={() => setEditing(q)}>
                    Open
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
