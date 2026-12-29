/** IDs are explicit: the evaluator and paper assembler do not share a spelling. */
export const FORECAST_PAPER_IDS = {
  'prelims:gs1': 'prelims_gs1',
  'prelims:csat': 'prelims_csat',
  'mains:essay': 'mains_essay',
  'mains:gs1': 'mains_gs1',
  'mains:gs2': 'mains_gs2',
  'mains:gs3': 'mains_gs3',
  'mains:gs4': 'mains_gs4',
  'mains:language': 'mains_qualifying_language',
  'mains:english': 'mains_qualifying_english',
  'mains:optional1': 'mains_optional_i',
  'mains:optional2': 'mains_optional_ii'
} as const

export type ForecastScopeId = keyof typeof FORECAST_PAPER_IDS
export type ForecastBlueprintId = (typeof FORECAST_PAPER_IDS)[ForecastScopeId]
export type SourceKind = 'pyq' | 'ncert' | 'standardBook' | 'currentAffairs'
export type CoverageStatus = 'audited' | 'partial' | 'unprocessed' | 'unknown'

export interface EvidenceRef {
  id: string
  kind: SourceKind
  title: string
  locator: string
  sourceVersion: string
  /** Canonical YYYY-MM-DD. Availability is not the event's date. */
  availableOn: string
}

export interface CoverageRow {
  kind: SourceKind
  status: CoverageStatus
  examined: number
  expected: number | null
}

export type Abstention = 'sourceGap' | 'notEvaluated' | 'noEligibleThemes' | 'insufficientHistory'
export type TopicSignal = 'recurrence' | 'recentShift' | 'currentAffairsLink' | 'staticLink'
export interface TopicLead {
  id: string
  title: string
  signals: readonly TopicSignal[]
  evidence: readonly EvidenceRef[]
}

export type LeadResult =
  | { status: 'candidate'; topics: readonly TopicLead[] }
  | { status: 'abstained'; reason: Abstention }

export interface FoldResult {
  year: number
  /** The count of observed relevant themes in this historical fold. */
  referenceCount: number
  forecast: { matched: number; returned: number }
  frequency: { matched: number; returned: number }
  recency: { matched: number; returned: number }
}

export type BacktestResult =
  | {
      status: 'evaluated'
      k: number
      folds: readonly FoldResult[]
      skipped: readonly { year: number; reason: Abstention }[]
    }
  | { status: 'abstained'; reason: Abstention }

export interface PreviewSection {
  id: string
  title: string
  /** Marks and word limits belong to the blueprint, not to a user score. */
  present: number
  attempt: number
  available: number
  marksPerQuestion: number | string
  maxAttempt?: number
  wrongMarkFraction?: string
  wordMin?: number
  wordLimit?: number
  items?: readonly { id: string; stem: string; options?: readonly string[] }[]
}

export interface PaperPreview {
  paperId: ForecastBlueprintId
  /** The resolved optional subject or qualifying language, if applicable. */
  subject?: string
  durationMinutes?: number
  totalAttempts?: number
  totalMarks?: string
  scoreable?: false
  groundingVerified?: false
  blueprint: 'repositoryTemplate' | 'fixture' | 'unsupported'
  sections: readonly PreviewSection[]
  variety:
    | { status: 'historyChecked'; excludedFamilies: number }
    | { status: 'noHistory' }
    | { status: 'notChecked' }
}

/** App adapters must establish paper identity and source ownership before rendering. */
export interface ForecastPreview {
  scope: {
    id: ForecastScopeId
    /** Reviewed optional subject or qualifying language name, if configured. */
    subject?: string
    selectionRequired?: boolean
  }
  sourceTrust?: 'unavailable' | 'synthetic_fixture' | 'owner_reviewed_snapshot'
  targetYear: number
  cutoff: string
  coverage: readonly CoverageRow[]
  leads: LeadResult
  backtest: BacktestResult
  paper?: PaperPreview
}

function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return !isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

export function visibleLeads(
  result: LeadResult,
  cutoff: string,
  coverage: readonly CoverageRow[]
): LeadResult {
  if (result.status === 'abstained') return result
  if (!isIsoDay(cutoff)) return { status: 'abstained', reason: 'sourceGap' }

  const availableKinds = new Set(
    coverage
      .filter((row) => (row.status === 'audited' || row.status === 'partial') && row.examined > 0)
      .map((row) => row.kind)
  )
  const topics = result.topics.flatMap((topic) => {
    const evidence = topic.evidence.filter(
      (ref) =>
        isIsoDay(ref.availableOn) &&
        ref.availableOn < cutoff &&
        availableKinds.has(ref.kind) &&
        ref.sourceVersion.trim() !== '' &&
        ref.locator.trim() !== ''
    )
    const kinds = new Set(evidence.map((ref) => ref.kind))
    const signals = topic.signals.filter((signal) => {
      if (signal === 'currentAffairsLink') return kinds.has('currentAffairs')
      if (signal === 'staticLink') return kinds.has('ncert') || kinds.has('standardBook')
      return kinds.has('pyq')
    })
    return evidence.length > 0 ? [{ ...topic, evidence, signals }] : []
  })
  return topics.length > 0 ? { status: 'candidate', topics } : {
    status: 'abstained', reason: result.topics.length ? 'sourceGap' : 'noEligibleThemes'
  }
}

/** Transport boundary: a response cannot revive a previous scope or claim data
 * when the authenticated resolver reports unavailable. */
export function matchesPreviewRequest(
  preview: ForecastPreview | null | undefined,
  scope: ForecastScopeId,
  targetYear: number
): preview is ForecastPreview {
  if (!preview || preview.scope?.id !== scope || preview.targetYear !== targetYear ||
      !isIsoDay(preview.cutoff) || preview.cutoff > `${targetYear}-01-01` ||
      !Array.isArray(preview.coverage)) return false
  const qualified = scope === 'mains:language' || scope === 'mains:optional1' || scope === 'mains:optional2'
  if (qualified && preview.scope.selectionRequired !== true &&
      (typeof preview.scope.subject !== 'string' ||
        !(scope === 'mains:language' ? /^[a-z]{2,3}$/ : /^[a-z][a-z0-9_-]*$/).test(preview.scope.subject))) {
    return false
  }
  if ((!qualified || preview.scope.selectionRequired) && preview.scope.subject !== undefined) return false
  if (preview.paper && (preview.paper.paperId !== FORECAST_PAPER_IDS[scope] ||
      preview.paper.subject !== preview.scope.subject ||
      preview.paper.scoreable !== false || preview.paper.groundingVerified !== false)) return false
  if (preview.sourceTrust === 'unavailable') {
    return preview.leads?.status === 'abstained' && preview.backtest?.status === 'abstained' &&
      preview.coverage.every((row) => row.examined === 0 && row.expected === null && row.status === 'unknown') &&
      (!preview.paper || preview.paper.sections.every((section) =>
        section.available === 0 && !section.items?.length
      ))
  }
  // This route has no archive authority. Synthetic examples belong to isolated panel tests.
  return false
}
