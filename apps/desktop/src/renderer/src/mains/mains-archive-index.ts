import catalogue from './mains-archive-catalogue.json'

export const YEARS = Array.from({ length: 11 }, (_, index) => 2016 + index)
export const SLOT_ORDER = [
  ['language-a', 'Paper A · qualifying Indian language'],
  ['english-b', 'Paper B · qualifying English'],
  ['essay', 'Paper I · Essay'],
  ['gs-1', 'Paper II · GS I'],
  ['gs-2', 'Paper III · GS II'],
  ['gs-3', 'Paper IV · GS III'],
  ['gs-4', 'Paper V · GS IV'],
  ['optional-1', 'Paper VI · Optional I'],
  ['optional-2', 'Paper VII · Optional II']
] as const

export type SourceRow = {
  year: number
  slot: string
  choice: string
  title: string
  url: string
  digest: string | null
}

export type ArchiveSlot = {
  slot: (typeof SLOT_ORDER)[number][0]
  label: string
  choice: string
  year: number
  state: 'historical-locator' | 'not-indexed' | 'ambiguous-locator'
  source: SourceRow | null
}

export const DEFAULT_CATALOGUE: SourceRow[] = catalogue
export const OFFICIAL_EXAM_INDEX =
  'https://www.upsc.gov.in/previous-exam-details/?q=Civil+Services+%28Main%29+Examination'
export const OFFICIAL_2026_EXAM =
  'https://www.upsc.gov.in/active-examinations/civil-services-main-examination-2026/'
export const OFFICIAL_PAPERS = 'https://www.upsc.gov.in/exam-documents/question-papers/'
export const OFFICIAL_ARCHIVE = 'https://www.upsc.gov.in/archived-exam-documents/question-papers/'

export function choices(
  rows: SourceRow[],
  slot: 'language-a' | 'optional-1' | 'optional-2'
): string[] {
  return [...new Set(rows.filter((row) => row.slot === slot).map((row) => row.choice))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
}

export function optionalChoices(rows: SourceRow[]): string[] {
  return [...new Set([...choices(rows, 'optional-1'), ...choices(rows, 'optional-2')])].sort(
    (a, b) => a.localeCompare(b)
  )
}

export function slots(
  rows: SourceRow[],
  year: number,
  language: string,
  optional: string
): ArchiveSlot[] {
  return SLOT_ORDER.map(([slot, label]) => {
    const choice = slot === 'language-a' ? language : slot.startsWith('optional-') ? optional : ''
    const matched = rows.filter(
      (row) => row.year === year && row.slot === slot && row.choice === choice
    )
    return {
      slot,
      label,
      year,
      choice,
      state:
        matched.length === 1
          ? 'historical-locator'
          : matched.length
            ? 'ambiguous-locator'
            : 'not-indexed',
      source: matched.length === 1 ? matched[0] : null
    }
  })
}
