import type { ApiMethod, components } from '@jarvis/shared'

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown
  ) {
    super(`API error ${status}`)
  }
}

/** The sidecar needs a few seconds to boot; screens that open at launch wait instead of failing. */
export const startupRetry = { tries: 60, delayMs: 500 }

const notReady = (res: { status: number; body: unknown }): boolean =>
  res.status === 503 && (res.body as { error?: string } | null)?.error === 'sidecar-not-ready'

/** Sent after a request that may have changed saved data, so a notice on screen can check itself. */
export const DATA_CHANGED = 'jarvis:data-changed'

/** Calls the sidecar through the preload bridge (main adds the token). */
export async function api<T>(
  method: ApiMethod,
  path: string,
  body?: unknown,
  retryStartup = true
): Promise<T> {
  let res = await window.jarvis.api({ method, path, body })
  for (let i = 0; retryStartup && i < startupRetry.tries && notReady(res); i++) {
    const engine = await window.jarvis.status?.().catch(() => null)
    if (engine?.error && !engine.ready) break
    await new Promise((r) => setTimeout(r, startupRetry.delayMs))
    res = await window.jarvis.api({ method, path, body })
  }
  if (res.status < 200 || res.status >= 300) throw new ApiError(res.status, res.body)
  if (method !== 'GET') window.dispatchEvent(new Event(DATA_CHANGED))
  return res.body as T
}

export const getHealth = (): Promise<components['schemas']['Health']> => api('GET', '/health')

type Schemas = components['schemas']

export type CsatTopic =
  Schemas['CsatStartIn']['topic'] | 'syllogisms' | 'number_series' | 'data_interpretation'
export type CsatStart = { topic: CsatTopic; size: 5 | 10 }
export type CsatSession = Omit<Schemas['CsatSessionOut'], 'topic' | 'items'> & {
  topic: CsatTopic
  items: Array<Omit<Schemas['CsatItemOut'], 'topic'> & { topic: CsatTopic }>
}
export type CsatReceipt = Schemas['CsatReceiptOut']
export type CsatChoice = Schemas['CsatChoiceIn']['choice']
export type CsatHistory = {
  entries: Array<{
    session_id: string
    topic: CsatTopic
    size: 5 | 10
    answered: number
    correct: number
    incorrect: number
    accuracy_pct: number | null
    completed: boolean
  }>
  by_topic: Array<{
    topic: CsatTopic
    sets: number
    answered: number
    correct: number
    accuracy_pct: number | null
  }>
  note: string
}
export const getCsatHistory = (): Promise<CsatHistory> => api('GET', '/csat/history')
export const getCurrentCsat = (): Promise<CsatSession | null> =>
  api('GET', '/csat/sessions/current')
export const startCsat = (body: CsatStart): Promise<CsatSession> =>
  api('POST', '/csat/sessions', body)
export const answerCsat = (
  id: string,
  position: number,
  choice: CsatChoice
): Promise<CsatReceipt> =>
  api('POST', `/csat/sessions/${encodeURIComponent(id)}/answers/${position}`, { choice })
export const getCsatReceipt = (id: string, position: number): Promise<CsatReceipt> =>
  api('GET', `/csat/sessions/${encodeURIComponent(id)}/answers/${position}`)

export const getSettings = (): Promise<Schemas['SettingsOut']> => api('GET', '/settings')
export const putSettings = (body: Schemas['SettingsIn']): Promise<Schemas['SettingsOut']> =>
  api('PUT', '/settings', body)
export const testAi = (): Promise<Schemas['AiTestOut']> => api('POST', '/llm/test')

export type SyllabusNode = Schemas['SyllabusNodeOut']
export type VaultDashboard = Schemas['DashboardSnapshotOut']
export const previewVaultDashboard = (): Promise<VaultDashboard> => api('GET', '/vault/dashboard')
export const saveVaultDashboard = (revision: string): Promise<Schemas['SaveDashboardOut']> =>
  api('POST', '/vault/dashboard', { revision })
export type LiveVaultDashboard = Schemas['LiveDashboardOut']
export const previewLiveVaultDashboard = (): Promise<LiveVaultDashboard> =>
  api('GET', '/vault/dashboard/live')
export const saveLiveVaultDashboard = (
  revision: string
): Promise<Schemas['SaveLiveDashboardOut']> => api('POST', '/vault/dashboard/live', { revision })

export const getSyllabusTree = (): Promise<SyllabusNode[]> => api('GET', '/syllabus/tree')
export const reloadSyllabus = (): Promise<Schemas['ReloadOut']> => api('POST', '/syllabus/reload')

export type LibraryDocument = Schemas['DocumentOut']
export type AddDocumentResult = Schemas['AddDocumentOut']
export type SearchHit = Schemas['SearchHit']
export const listDocuments = (): Promise<LibraryDocument[]> => api('GET', '/library/documents')
export const addDocument = (path: string): Promise<AddDocumentResult> =>
  api('POST', '/library/documents', { path })
export const searchLibrary = (q: string): Promise<SearchHit[]> =>
  api('GET', `/library/search?q=${encodeURIComponent(q)}`)

export const getDocumentInfo = (id: number): Promise<LibraryDocument> =>
  api('GET', `/library/documents/${id}`)
export const getDocumentFile = (id: number): Promise<{ contentType: string; base64: string }> =>
  api('GET', `/library/documents/${id}/file`)
export const savePosition = (id: number, page: number): Promise<LibraryDocument> =>
  api('PUT', `/library/documents/${id}/position`, { page })

export type StudySession = Schemas['SessionOut']
export type ChunkInfo = Schemas['ChunkOut']
export const listChunks = (docId: number, page: number): Promise<ChunkInfo[]> =>
  api('GET', `/library/documents/${docId}/pages/${page}/chunks`)
export const getActiveSession = (): Promise<StudySession | null> => api('GET', '/sessions/active')
export const startSession = (document_id: number, start_chunk_id: number): Promise<StudySession> =>
  api('POST', '/sessions', { document_id, start_chunk_id })
export const endSession = (
  id: number,
  end_chunk_id: number,
  focused_seconds?: number
): Promise<StudySession> => api('POST', `/sessions/${id}/end`, { end_chunk_id, focused_seconds })
export const cancelSession = (id: number): Promise<StudySession> =>
  api('POST', `/sessions/${id}/cancel`)
export const setSessionTags = (id: number, node_ids: string[]): Promise<StudySession> =>
  api('PUT', `/sessions/${id}/tags`, { node_ids })

export type Gate = Schemas['GateOut']
export type GateQuestion = Schemas['GateQuestion']
export type GateAnswer = Schemas['AnswerOut']
export type GateResult = Schemas['ResultOut']
export const createGate = (sessionId: number): Promise<Gate> =>
  api('POST', `/sessions/${sessionId}/gate`)
export const answerGate = (
  sessionId: number,
  question_id: number,
  chosen_index: number,
  confidence: 'G' | 'A' | 'R',
  time_ms?: number
): Promise<GateAnswer> =>
  api('POST', `/sessions/${sessionId}/gate/answer`, {
    question_id,
    chosen_index,
    confidence,
    time_ms
  })
export const finishGate = (sessionId: number): Promise<GateResult> =>
  api('POST', `/sessions/${sessionId}/gate/finish`)
export const skipGate = (sessionId: number, penalty = true): Promise<GateResult> =>
  api('POST', `/sessions/${sessionId}/gate/skip`, { penalty })
export const reportQuestion = (questionId: number, reason = ''): Promise<Schemas['ReportOut']> =>
  api('POST', `/questions/${questionId}/report`, { reason })
export const getAwaitingGate = (): Promise<StudySession | null> =>
  api('GET', '/sessions/awaiting-gate')

export type ReviewCard = Schemas['ReviewCard']
export type ReviewStats = Schemas['ReviewStats']
export const getShutdownQueue = (): Promise<ReviewCard[]> => api('GET', '/review/shutdown')
export const getReviewQueue = (): Promise<ReviewCard[]> => api('GET', '/review/queue')
export const getReviewStats = (): Promise<ReviewStats> => api('GET', '/review/stats')
export type WeeklyTest = Schemas['WeeklyTestOut']
export const getWeeklyTest = (): Promise<WeeklyTest> => api('GET', '/review/weekly-test')
export const saveWeeklyTestDraft = (
  answers: { question_id: number; chosen_index: number }[]
): Promise<WeeklyTest> => api('PUT', '/review/weekly-test/draft', { answers })
export const submitWeeklyTest = (
  answers: { question_id: number; chosen_index: number }[]
): Promise<WeeklyTest> => api('POST', '/review/weekly-test/submit', { answers })
export type ReviewPreview = { answer_index: number; explanation: string; source_quote: string }
export type ReviewAnswer = ReviewPreview & {
  chosen_index: number
  correct: boolean
  answer_receipt: string
}
export const answerReviewCard = (
  cardId: number,
  chosenIndex: number,
  revision: string,
  resume = false,
  firstResponseOnly = false
): Promise<ReviewAnswer> =>
  api(
    'POST',
    `/review/cards/${cardId}/answer`,
    {
      chosen_index: chosenIndex,
      revision,
      ...(resume ? { resume: true } : {}),
      ...(firstResponseOnly ? { first_response_only: true } : {})
    },
    !firstResponseOnly
  )
export const revealReviewPreview = (cardId: number, revision: string): Promise<ReviewPreview> =>
  api('GET', `/review/cards/${cardId}/preview?revision=${encodeURIComponent(revision)}`)
export const rateReviewCard = (
  cardId: number,
  rating: 1 | 2 | 3 | 4,
  revision: string,
  answerReceipt: string,
  firstResponseOnly = false
): Promise<Schemas['RateOut']> =>
  api(
    'POST',
    `/review/cards/${cardId}/rate`,
    {
      rating,
      revision,
      answer_receipt: answerReceipt,
      ...(firstResponseOnly ? { first_response_only: true } : {})
    },
    !firstResponseOnly
  )

export type NodeCoverage = Schemas['NodeCoverage']
export type TodayDashboard = Schemas['TodayOut']
export const getCoverage = (): Promise<NodeCoverage[]> => api('GET', '/coverage/nodes')
export const getToday = (): Promise<TodayDashboard> => api('GET', '/dashboard/today')

export type GameProgress = Schemas['ProgressOut'] & { xp_spent?: number }
export const getProgress = (): Promise<GameProgress> => api('GET', '/gamification/progress')

export type GuardStatus = Schemas['GuardOut']
export const getGuard = (): Promise<GuardStatus> => api('GET', '/guard/status')
export const setBadDay = (active: boolean): Promise<GuardStatus> =>
  api('PUT', '/guard/bad-day', { active })
export const ackRestDay = (): Promise<GuardStatus> => api('POST', '/guard/rest-day/ack')

export type DayPlan = Schemas['DailyPreview']
export type PlannerStatus = Schemas['StatusOut']
export const makePlan = (free_hours: number, weak_subject?: string): Promise<DayPlan> =>
  api('POST', '/planner/plan', { free_hours, ...(weak_subject && { weak_subject }) })
export const commitPlan = (body: Schemas['CommitIn']): Promise<Schemas['Committed']> =>
  api('POST', '/planner/commit', body)
export const getPlannerStatus = (): Promise<PlannerStatus> => api('GET', '/planner/status')

export type TruthRetainedDay = {
  date: string
  verified_minutes: number
  retained_minutes: number
}
export type TruthRetained = {
  days: TruthRetainedDay[]
  verified_minutes: number
  retained_minutes: number
  retention_share_pct: number | null
  avg_daily_retained_minutes: number
}
export type TruthRiskNode = {
  node_id: string | null
  title: string
  cards: number
  due_now: number
  below_target: number
  mean_retrievability_pct: number | null
}
export type TruthForgettingRisk = {
  total_cards: number
  due_now: number
  below_target: number
  target_retention_pct: number
  at_risk_nodes: TruthRiskNode[]
}
export type Truth = Schemas['TruthOut'] & {
  retained: TruthRetained
  forgetting_risk: TruthForgettingRisk
}
export const getTruth = (): Promise<Truth> => api('GET', '/insights/truth')

export type PrivacySummary = Schemas['PrivacyOut']
export const getPrivacy = (): Promise<PrivacySummary> => api('GET', '/privacy/summary')
export const deletePrivacyCategory = (id: string): Promise<PrivacySummary> =>
  api('DELETE', `/privacy/${id}?confirm=yes`)

export type FocusSummary = Schemas['FocusSummaryOut']
export const getFocusSummary = (): Promise<FocusSummary> => api('GET', '/focus/summary?days=14')

export type PyqPaper = Schemas['PaperOut']
export type PyqQuestion = Schemas['PyqOut']
export type PyqImportResult = Schemas['ImportOut']
export const importPyq = (): Promise<PyqImportResult> => api('POST', '/pyq/import', {})
export const getPyqPapers = (): Promise<PyqPaper[]> => api('GET', '/pyq/papers')
export const getPyqQuestion = (id: string, revision?: string): Promise<PyqQuestion> =>
  api(
    'GET',
    `/pyq/questions/${encodeURIComponent(id)}${revision ? `?review_revision=${encodeURIComponent(revision)}` : ''}`
  )
export const getPyqQuestions = (
  phase: string,
  year: number,
  paper: string,
  status?: string
): Promise<PyqQuestion[]> =>
  api(
    'GET',
    `/pyq/questions?phase=${phase}&year=${year}&paper=${encodeURIComponent(paper)}${status ? `&status=${status}` : ''}&limit=200`
  )
export const savePyq = (
  id: string,
  body: { stem?: string; options?: string[]; answer?: string }
): Promise<PyqQuestion> => api('PUT', `/pyq/questions/${id}`, body)
export const verifyPyq = (id: string): Promise<PyqQuestion> =>
  api('POST', `/pyq/questions/${id}/verify`)

export type PyqPractice = Schemas['PracticeStartOut']
export type PyqPracticeResult = Schemas['PracticeFinishOut']
export type PyqPracticeHandoff = Schemas['PracticeAutopsyOut']
export type PyqPracticeChoice = Schemas['PracticeFinishIn']['choice']
export type PyqConfidencePct = NonNullable<Schemas['PracticeFinishIn']['confidence_pct']>
export type PyqMistakeType = Schemas['PracticeAutopsyIn']['mistake_type']
export type PyqPracticeTraps = Schemas['PracticeTrapsOut']
export type PyqTrapStats = Schemas['TrapStatsOut']
export type PyqTrapKind = Schemas['TrapCue']['kind']
export type PyqDrill = Schemas['PracticeDrillOut']
export type PyqPracticeInsights = Schemas['PracticeInsightsOut']
export type PyqSectionalRun = Schemas['SectionalRunOut']
export type PyqSectionalTopic = Schemas['SectionalTopicOut']
export type PyqSectionalStart = Schemas['SectionalStartIn']
export type PyqSectionalAggregate = Schemas['SectionalAggregateOut']
export type PyqBouncer = Schemas['BouncerOut']
export type PyqBouncerMark = Schemas['BouncerMarkOut']
export type ThreePassPlan = Schemas['ThreePassPlanOut']
export type ThreePassSourceInput = Schemas['ThreePassSourceIn']
export type ThreePassAnalysisInput = Schemas['ThreePassAnalysisIn']
const threePassPath = (id: string): string => `/pyq/three-pass/${encodeURIComponent(id)}`
export const getThreePass = (qid: string): Promise<ThreePassPlan | null> =>
  api('GET', `/pyq/questions/${encodeURIComponent(qid)}/three-pass`)
export const enrollThreePass = (attemptId: string): Promise<ThreePassPlan> =>
  api('POST', `/pyq/practice/${encodeURIComponent(attemptId)}/three-pass`, { confirmed: true })
export const confirmThreePassSource = (
  id: string,
  body: ThreePassSourceInput
): Promise<ThreePassPlan> => api('POST', `${threePassPath(id)}/source`, body)
export const confirmThreePassAnalysis = (
  id: string,
  body: ThreePassAnalysisInput
): Promise<ThreePassPlan> => api('POST', `${threePassPath(id)}/analysis`, body)
export const openThreePass = (
  id: string,
  version: number,
  passNumber: 2 | 3,
  retryFailed: boolean
): Promise<Schemas['ThreePassOpenOut']> =>
  api('POST', `${threePassPath(id)}/open`, {
    version,
    pass_number: passNumber,
    retry_failed: retryFailed,
    confirmed: true
  })
export const resetThreePass = (
  id: string,
  version: number
): Promise<Schemas['ThreePassResetOut']> =>
  api('DELETE', threePassPath(id), { version, confirmed: true })
export const startPyqPractice = (id: string): Promise<PyqPractice> =>
  api('POST', `/pyq/questions/${encodeURIComponent(id)}/practice`)
export const finishPyqPractice = (
  id: string,
  choice: PyqPracticeChoice,
  confidence?: PyqConfidencePct
): Promise<PyqPracticeResult> =>
  api('POST', `/pyq/practice/${encodeURIComponent(id)}/finish`, {
    choice,
    ...(confidence === undefined ? {} : { confidence_pct: confidence })
  })
export const savePyqMistake = (
  id: string,
  mistake_type: PyqMistakeType
): Promise<PyqPracticeHandoff> =>
  api('POST', `/pyq/practice/${encodeURIComponent(id)}/autopsy`, { mistake_type })

export const getPyqPracticeCues = (id: string): Promise<PyqPracticeTraps> =>
  api('GET', `/pyq/practice/${encodeURIComponent(id)}/traps`)
export const getPyqTrapStats = (): Promise<PyqTrapStats> => api('GET', '/pyq/traps/stats')
export const getPyqPracticeInsights = (): Promise<PyqPracticeInsights> =>
  api('GET', '/pyq/practice/insights')
export const getSectionalTopics = (): Promise<PyqSectionalTopic[]> =>
  api('GET', '/pyq/sectional/topics')
export const getActiveSectional = (): Promise<PyqSectionalRun | null> =>
  api('GET', '/pyq/sectional/active')
export const getLatestSectional = (): Promise<PyqSectionalRun | null> =>
  api('GET', '/pyq/sectional/latest')
export const getSectionalAggregate = (): Promise<PyqSectionalAggregate> =>
  api('GET', '/pyq/sectional/aggregate')
export const startSectional = (body: PyqSectionalStart): Promise<PyqSectionalRun> =>
  api('POST', '/pyq/sectional', body)
export const chooseSectional = (
  id: string,
  position: number,
  choice: PyqPracticeChoice
): Promise<Schemas['SectionalChoiceOut']> =>
  api('PUT', `/pyq/sectional/${encodeURIComponent(id)}/items/${position}`, { choice })
export const finishSectional = (id: string): Promise<PyqSectionalRun> =>
  api('POST', `/pyq/sectional/${encodeURIComponent(id)}/finish`)
const pyqBouncerPath = (id: string): string => `/pyq/questions/${encodeURIComponent(id)}/bouncer`
export const getPyqBouncers = (): Promise<PyqBouncer[]> => api('GET', '/pyq/bouncers')
export const getPyqBouncerMark = (id: string): Promise<PyqBouncerMark> =>
  api('GET', pyqBouncerPath(id))
export const markPyqBouncer = (id: string): Promise<PyqBouncerMark> =>
  api('PUT', pyqBouncerPath(id))
export const removePyqBouncer = (id: string): Promise<PyqBouncerMark> =>
  api('DELETE', pyqBouncerPath(id))
export const startPyqBouncer = (id: string): Promise<PyqPractice> =>
  api('POST', `${pyqBouncerPath(id)}/practice`)
// M6.10/M6.14 trainers. Manual types until packages/shared gen:api is re-run.
export type PyqBouncerSuggestion = {
  question_id: string
  stem: string
  year: number
  number: number
  page: number | null
  score: number
  reasons: string[]
}
export const getPyqBouncerSuggestions = (): Promise<PyqBouncerSuggestion[]> =>
  api('GET', '/pyq/bouncers/suggestions')
export type StatementRound = {
  available: boolean
  reason: string | null
  label: string
  pyq: { question_id: string; year: number; number: number; page: number | null; stem: string } | null
  statements: string[]
  choices: number[]
  fingerprint: string | null
  variant: number
}
export type StatementReceipt = {
  outcome: 'correct' | 'incorrect' | 'skipped'
  chosen_count: number | null
  correct_count: number
  verdicts: {
    statement: string
    truth: boolean
    mark: boolean | null
    mark_correct: boolean | null
    source: { title: string; page: number; chunk_id: number; book_sha256: string; line: string }
  }[]
  label: string
}
export const getStatementRound = (variant = 0): Promise<StatementRound> =>
  api('GET', `/pyq/statement-trainer?variant=${variant}`)
export const checkStatementRound = (body: {
  pyq_id: string
  fingerprint: string
  chosen_count: number | null
  marks: (boolean | null)[]
  variant: number
}): Promise<StatementReceipt> => api('POST', '/pyq/statement-trainer/check', body)
export const startPyqDrill = (id: string): Promise<PyqDrill> =>
  api('POST', `/pyq/questions/${encodeURIComponent(id)}/drill`)
export const syncPyqDrill = (id: string, continue_to_notes = false): Promise<PyqDrill> =>
  api('POST', `/pyq/drill/${encodeURIComponent(id)}/sync`, { continue_to_notes })
export const savePyqDrillNote = (id: string, note: string): Promise<PyqDrill> =>
  api('PUT', `/pyq/drill/${encodeURIComponent(id)}/note`, { note })

export type PyqTag = Schemas['PyqTagOut']
export const suggestPyqTags = (id: string): Promise<PyqTag[]> =>
  api('POST', `/pyq/questions/${id}/suggest-tags`)
export const suggestPyqTagsBatch = (limit: number): Promise<Schemas['BatchOut']> =>
  api('POST', '/pyq/suggest-tags', { limit })
export const decidePyqTag = (
  id: string,
  node: string,
  decision: 'accept' | 'reject'
): Promise<PyqTag[]> =>
  api('PUT', `/pyq/questions/${id}/tags/${encodeURIComponent(node)}`, { decision })
export const addPyqTag = (id: string, node_id: string): Promise<PyqTag[]> =>
  api('POST', `/pyq/questions/${id}/tags`, { node_id })

export type PyqTrends = Schemas['TrendsOut']
export type PyqDrift = Schemas['DriftOut']
export const getPyqTrends = (): Promise<PyqTrends> => api('GET', '/pyq/trends')
export const getPyqDrift = (): Promise<PyqDrift> => api('GET', '/pyq/drift')

export type PyqSource = Schemas['PyqSourceOut']
export type PyqSources = Schemas['PyqSourcesOut']
export type PracticeSources = Schemas['PracticeSourcesOut']
export type CheckedPyqPassage = Schemas['PyqComparedPassage']
export const findPracticeSources = (attemptId: string): Promise<PracticeSources> =>
  api('GET', `/pyq/practice/${encodeURIComponent(attemptId)}/sources`)
export type PyqSourceComparison = Schemas['PyqCompareOut']
const pyqSourcesPath = (id: string): string => `/pyq/questions/${encodeURIComponent(id)}/sources`
export const findPyqSources = (id: string): Promise<PyqSources> => api('GET', pyqSourcesPath(id))
export const comparePyqSources = (id: string, chunkIds: number[]): Promise<PyqSourceComparison> =>
  api(
    'GET',
    `${pyqSourcesPath(id)}/compare?${chunkIds.map((chunkId) => `chunk_id=${chunkId}`).join('&')}`
  )
export const savePyqSource = (id: string, chunkId: number): Promise<PyqSources> =>
  api('PUT', `${pyqSourcesPath(id)}/${chunkId}`)
export const removePyqSource = (id: string, chunkId: number): Promise<PyqSources> =>
  api('DELETE', `${pyqSourcesPath(id)}/${chunkId}`)

export type PyqNotebookEntry = Schemas['NotebookEntryOut']
export type PyqNotebookQuestion = Schemas['NotebookQuestionOut']
const notebookPath = (id: string): string => `/pyq/notebook/${encodeURIComponent(id)}`
export const getPyqNotebook = (): Promise<PyqNotebookEntry[]> => api('GET', '/pyq/notebook')
export const openPyqNotebookQuestion = (
  id: string,
  revision?: string
): Promise<PyqNotebookQuestion> =>
  api('GET', `${notebookPath(id)}${revision ? `?revision=${encodeURIComponent(revision)}` : ''}`)
export const savePyqNotebook = (
  id: string,
  body: Schemas['NotebookSaveIn']
): Promise<PyqNotebookQuestion> => api('PUT', notebookPath(id), body)
export const deletePyqNotebook = (entry: PyqNotebookEntry): Promise<Schemas['NotebookDeleteOut']> =>
  api(
    'DELETE',
    `${notebookPath(entry.question_id)}/${encodeURIComponent(entry.revision)}?token=${encodeURIComponent(entry.token)}`
  )

export type TopperCopy = Schemas['CopyOut']
export type TopperDiff = Schemas['DiffOut']
export type TopperOcrSuggestion = Schemas['OcrSuggestionOut']
