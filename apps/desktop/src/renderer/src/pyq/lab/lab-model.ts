import type { components } from '@jarvis/shared'

export function paperKind(paper: string): string {
  return /csat|(?:^|[^a-z0-9])(?:ii|2)$|gs2$/i.test(paper) ? 'CSAT' : 'GS'
}

/** Only an answer the owner confirmed on a verified question can score. */
export function keyFor(q: {
  status: string
  answer: string | null
  answer_source: string
}): string {
  const answer = (q.answer ?? '').toLowerCase()
  return q.status === 'verified' && q.answer_source === 'owner-verified' && /^[a-d]$/.test(answer)
    ? answer
    : ''
}

export function matches(paths: string[][], filters: string[]): boolean {
  return (
    !filters.some(Boolean) ||
    paths.some((path) => filters.every((value, i) => !value || path[i] === value))
  )
}

export function sample<T>(rows: T[], size = 15): T[] {
  const copy = rows.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = copy[i]
    copy[i] = copy[j]
    copy[j] = temp
  }
  return copy.slice(0, size)
}

// Inferred labels are display hints only. Never write them to the reviewed syllabus.
const subjects: [string, string, RegExp][] = [
  ['Polity', 'Constitution', /constitution|fundamental rights|directive principles|amendment/i],
  [
    'Polity',
    'Government',
    /parliament|governor|judiciary|lok sabha|rajya sabha|minister|supreme court|president of india|panchayat/i
  ],
  [
    'History',
    'Modern India',
    /gandhi|congress|independence|british|colonial|east india company|swadeshi/i
  ],
  ['History', 'Medieval India', /mughal|sultanate|akbar|vijayanagar|maratha/i],
  ['History', 'Ancient India', /vedic|ashoka|maurya|harappa|gupta empire|sangam|buddh|jain/i],
  [
    'Art & Culture',
    'Heritage',
    /temple|dance|sculpture|architecture|folk|painter|music|literature/i
  ],
  [
    'Environment',
    'Biodiversity',
    /species|habitat|national park|wildlife|forest|wetland|ecosystem|biodiversity|sanctuary/i
  ],
  [
    'Environment',
    'Climate',
    /carbon|greenhouse|emission|pollut|ozone|global warming|climate change/i
  ],
  ['Agriculture', 'Farming', /irrigation|crop|cultivat|livestock|fertilizer|agricultur|farmer/i],
  ['Economy', 'Finance', /bank|inflation|currency|monetary|bond|credit|securities|rupee/i],
  ['Economy', 'Trade & fiscal policy', /budget|tax|export|import\b|econom|fiscal|gdp|subsid/i],
  [
    'Geography',
    'Physical geography',
    /river|rainfall|mountain|ocean|latitude|atmospher|tropospher|monsoon|soil|mineral|island|lake|glacier/i
  ],
  [
    'International relations',
    'World affairs',
    /united nations|nato|asean|bilateral|treaty|member countries|world trade/i
  ],
  [
    'Science & Technology',
    'Applied science',
    /satellite|energy|technology|nuclear|quantum|hydrogen|electr|spacecraft|computer/i
  ],
  [
    'Science & Technology',
    'Life sciences',
    /virus|bacteria|genes|dna|vaccine|protein|disease|cell|vitamin/i
  ]
]

export function infer(text: string, paper: string): string[] {
  if (paperKind(paper) === 'CSAT') {
    if (/passage|author|crux|assumption|inference/i.test(text)) return ['Comprehension', 'Reading']
    if (/arrange|direction|conclusion|statement|seating|sequence|code/i.test(text))
      return ['Reasoning', 'Logic']
    if (/graph|chart|table below/i.test(text)) return ['Data interpretation', 'Charts']
    if (/\d|number|percent|ratio|distance|average/i.test(text)) return ['Numeracy', 'Arithmetic']
  } else {
    const rule = subjects.find(([, , pattern]) => pattern.test(text))
    if (rule) return rule.slice(0, 2) as string[]
  }
  return ['Unclassified']
}

export function sampleSize<T>(rows: T[], size: number): T[] {
  return sample(rows, Math.max(1, Math.min(rows.length, Math.floor(size))))
}

export type Attempt = components['schemas']['LabAttempt']
export type Picks = Attempt['picks']
export type Choice = Picks[string]
export const CHOICES: Choice[] = ['a', 'b', 'c', 'd']

export type Score = { correct: number; graded: number; skipped: number; unscored: number }

export function score({ ids, picks, keys }: Attempt): Score {
  const answered = ids.filter((id) => picks[id])
  const graded = answered.filter((id) => keys[id])
  const correct = graded.filter((id) => keys[id] === picks[id]).length
  return {
    correct,
    graded: graded.length,
    skipped: ids.length - answered.length,
    unscored: answered.length - graded.length
  }
}

export type MockPaper = NonNullable<Attempt['mock']>['paper']
const MARKS: Record<MockPaper, number> = { gs: 2, csat: 2.5, other: 0 }

export type MockResult = {
  correct: number
  wrong: number
  blank: number
  seconds: number
  /** Null when there is no official key to mark against. */
  marks: number | null
  max: number | null
  /** CSAT only: 33% of the paper. */
  qualifying: number | null
}

export function mockResult(attempt: Attempt): MockResult | null {
  const { mock } = attempt
  if (!mock) return null
  const s = score(attempt)
  const each = MARKS[mock.paper]
  const marked = each > 0 && attempt.ids.every((id) => attempt.keys[id])
  const wrong = s.graded - s.correct
  const max = marked ? attempt.ids.length * each : null
  return {
    correct: s.correct,
    wrong,
    blank: s.skipped,
    seconds: mock.seconds,
    marks: marked ? Math.round((s.correct - wrong * mock.penalty) * each * 100) / 100 : null,
    max,
    qualifying: max !== null && mock.paper === 'csat' ? Math.floor(max * 0.33) : null
  }
}

/** Display-only extraction. Do not repair the source or supply a key. */
export function recover(raw: string | null): { stem: string; options: string[] } | null {
  if (!raw) return null
  const markers = Array.from(raw.matchAll(/^\(([a-d])\)[ \t]+/gm))
  if (markers.map((m) => m[1]).join('') !== 'abcd') return null
  const stem = raw.slice(0, markers[0].index).trim()
  const options = markers.map((m, i) =>
    raw.slice(m.index + m[0].length, markers[i + 1]?.index).trim()
  )
  if (!stem || options.some((o) => !o || o.length > 500) || new Set(options).size !== 4) return null
  return { stem, options }
}

/**
 * Display-only cleanup so an imported question prints like paper text
 * instead of raw OCR lines: hyphenated breaks join, single line breaks
 * become spaces (numbered statements keep their own line), stray OCR
 * marks and space-before-punctuation go. Wording is never invented and
 * the stored question is untouched; archive review still shows raw text.
 */
export function cleanPaperText(text: string): string {
  const joined = text
    .replace(/\r\n?/g, '\n')
    .replace(/(\p{L})-\n(?=\p{Ll})/gu, '$1')
    .replace(/(^|\s)<(?=[A-Z])/g, '$1')
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .reduce(
          (out, line) =>
            out === ''
              ? line
              : `${out}${/^(\d{1,2}[.)]\s|\((?:i{1,3}|iv|v)\)\s)/.test(line) ? '\n' : ' '}${line}`,
          ''
        )
    )
    .filter(Boolean)
    .join('\n\n')
  return joined
    .replace(/\b([a-z]{3,}) \. ([a-z])/g, '$1 $2')
    .replace(/[ \t]+([.,;:!?%])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Wall clock, so a sleeping laptop still runs out of time. Call it from events only. */
export const nowMs = (): number => Date.now()
