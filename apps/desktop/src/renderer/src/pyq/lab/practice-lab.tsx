import { useEffect, useMemo, useState } from 'react'
import {
  getPyqPapers,
  getPyqQuestions,
  getSyllabusTree,
  importPyq,
  listDocuments,
  type PyqQuestion,
  type SyllabusNode
} from '../../api/client'
import { ExamPaper } from '../../components/exam-paper'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { useGate } from '../../gate/gate-host'
import { useLocale } from '../../i18n/locale-context'
import { usePyqLabText } from '../../i18n/screens/pyq-lab'
import { Clock } from './clock'
import {
  CHOICES,
  cleanPaperText,
  infer,
  keyFor,
  matches,
  mockResult,
  nowMs,
  paperKind,
  recover,
  sample,
  sampleSize,
  score,
  type Attempt,
  type Choice,
  type MockResult,
  type Picks
} from './lab-model'
import {
  findNcertDocument,
  ncertReference,
  ncertTagCounts,
  ncertTagFor,
  ncertTagSearchText,
  pyqLabel,
  type NcertPageTag
} from './ncert-page-tags'
import { OriginalPapers } from './original-papers'
import { SheetMock, type Sheet } from './sheet-mock'
import { SheetReview } from './sheet-review'
import { useJournal } from './use-journal'

type LabQuestion = PyqQuestion & {
  recovered: boolean
  inferred: boolean
  usable: boolean
  paths: string[][]
  search: string
}
type View = 'Papers' | 'Practice' | 'Bookmarks' | 'Progress' | 'Archive' | 'History'
type Test = { rows: LabQuestion[]; end: number; picks: Picks; reviewing: boolean }

const VIEWS: [View, string, string][] = [
  ['Papers', 'Original papers', 'मूल प्रश्नपत्र'],
  ['Practice', 'Question practice', 'प्रश्न अभ्यास'],
  ['Bookmarks', 'Bookmarks', 'सहेजे गए'],
  ['Progress', 'Progress', 'प्रगति'],
  ['Archive', 'Archive', 'संग्रह'],
  ['History', 'History', 'इतिहास']
]
const FACETS: [string, string][] = [
  ['Year', 'वर्ष'],
  ['Subject', 'विषय'],
  ['Theme', 'थीम'],
  ['Microtheme', 'उपविषय']
]
const NO_FILTERS = ['', '', '', '']
const PAGE = 20
const field = 'min-h-10 min-w-0 rounded-lg border border-line bg-app-bg px-2'

async function loadBank(): Promise<LabQuestion[]> {
  const [papers, tree] = await Promise.all([getPyqPapers(), getSyllabusTree()])
  const groups = await Promise.all(
    papers
      .filter((p) => p.phase === 'prelims')
      .map((p) => getPyqQuestions(p.phase, p.year, p.paper))
  )
  const index = new Map<string, string[]>()
  const visit = (nodes: SyllabusNode[], parent: string[]): void => {
    for (const node of nodes) {
      const path = [...parent, node.title]
      index.set(node.id, path.slice(-3))
      visit(node.children, path)
    }
  }
  visit(tree, [])
  return groups.flat().map((source) => {
    const draft = source.status === 'failed' ? recover(source.raw_text) : null
    const q = draft ? { ...source, ...draft } : source
    const accepted = (q.tags ?? [])
      .filter((tag) => tag.status === 'accepted')
      .map((tag) => index.get(tag.node_id) ?? [tag.title])
    const paths = accepted.length ? accepted : [infer(q.stem || q.raw_text || '', q.paper)]
    return {
      ...q,
      recovered: draft !== null,
      inferred: accepted.length === 0,
      usable:
        draft !== null ||
        (q.status !== 'failed' &&
          q.options.length === 4 &&
          q.options.every((option) => option.trim().length > 0) &&
          new Set(q.options.map((option) => option.trim().toLowerCase())).size === 4 &&
          q.stem.trim().length > 0),
      paths,
      search: [
        q.id,
        q.raw_text,
        q.stem,
        ...q.options,
        ...paths.flat(),
        ncertTagSearchText(ncertTagFor(q.id))
      ]
        .join(' ')
        .toLowerCase()
    }
  })
}

const without = (picks: Picks, id: string): Picks => {
  const next = { ...picks }
  delete next[id]
  return next
}

export type NcertJumpResult = { text: string; bookId?: number } | null

export function PracticeLab({
  onBack,
  initialQuestionId,
  initialView,
  onOpenNcertPage
}: {
  onBack: () => void
  /** Deep link from the NCERT reader: open practice on this exact question. */
  initialQuestionId?: string
  /** Deep link from the bundled-tags entry: land on question practice. */
  initialView?: View
  /** Test seam; defaults to the gate's reader request (opens the Study reader). */
  onOpenNcertPage?: (request: { documentId: number; page: number }) => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const { requestReader } = useGate()
  const text = usePyqLabText()
  const { data, error, update, reload } = useJournal()
  const [bank, setBank] = useState<LabQuestion[] | null>(null)
  const [bankError, setBankError] = useState(false)
  const [bankTry, setBankTry] = useState(0)
  const [view, setView] = useState<View>(initialQuestionId ? 'Practice' : (initialView ?? 'Papers'))
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [paper, setPaper] = useState('GS')
  const [query, setQuery] = useState(initialQuestionId ?? '')
  const [filters, setFilters] = useState(NO_FILTERS)
  const [random, setRandom] = useState<LabQuestion[] | null>(null)
  const [test, setTest] = useState<Test | null>(null)
  const [size, setSize] = useState('25')
  const [minutes, setMinutes] = useState('30')
  const [limit, setLimit] = useState(PAGE)
  const [ncertOnly, setNcertOnly] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importFailed, setImportFailed] = useState(false)

  useEffect(() => {
    let active = true
    loadBank()
      .then((rows) => {
        if (!active) return
        setBank(rows)
        setBankError(false)
      })
      .catch(() => active && setBankError(true))
    return () => {
      active = false
    }
  }, [bankTry])

  // App chrome follows the global preference. Journal.hindi remains the
  // explicitly saved language of the bundled bilingual worked solutions.
  const hindi = locale === 'hi'
  const solutionHindi = data?.hindi ?? false
  const errorText =
    error &&
    [
      error.detail ?? text(error.kind === 'load' ? 'loadFailed' : 'saveFailed'),
      ...(error.kind === 'save' ? [text('notSaved')] : [])
    ].join(' ')
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const running = test !== null && !test.reviewing

  // PYQ -> NCERT: jump to the exact tagged page when the chapter PDF is in
  // the library. A whole-book match or a missing chapter is said plainly;
  // the chapter-internal pdf_page is never passed off as a book page.
  async function openNcert(tag: NcertPageTag): Promise<NcertJumpResult> {
    if (tag.status !== 'tagged' || tag.pdf_page === null) return null
    let docs
    try {
      docs = await listDocuments()
    } catch {
      return {
        text: tr(
          'Could not load the library to find this NCERT chapter.',
          'यह NCERT अध्याय खोजने के लिए लाइब्रेरी नहीं खुली।'
        )
      }
    }
    const found = findNcertDocument(docs, tag)
    if (found.kind === 'chapter') {
      ;(onOpenNcertPage ?? requestReader)({
        documentId: found.document.id,
        page: tag.pdf_page
      })
      return null
    }
    if (found.kind === 'book')
      return {
        bookId: found.document.id,
        text: tr(
          `The book “${found.document.title}” is in the library, but the chapter PDF ${tag.chapter_file} is not, so the exact page cannot open yet. Import the chapter PDF for page ${tag.pdf_page}, paragraph ${tag.paragraph_index_on_page}.`,
          `पुस्तक “${found.document.title}” लाइब्रेरी में है, लेकिन अध्याय PDF ${tag.chapter_file} नहीं है, इसलिए सटीक पृष्ठ अभी नहीं खुल सकता। पृष्ठ ${tag.pdf_page}, अनुच्छेद ${tag.paragraph_index_on_page} के लिए अध्याय PDF आयात करें।`
        )
      }
    return {
      text: tr(
        `This NCERT chapter is not in the library yet. Import ${tag.chapter_file} (Class ${tag.class} ${tag.book_title}) and this button will open page ${tag.pdf_page}, paragraph ${tag.paragraph_index_on_page}.`,
        `यह NCERT अध्याय अभी लाइब्रेरी में नहीं है। ${tag.chapter_file} (कक्षा ${tag.class} ${tag.book_title}) आयात करें, फिर यह बटन पृष्ठ ${tag.pdf_page}, अनुच्छेद ${tag.paragraph_index_on_page} खोलेगा।`
      )
    }
  }
  const openNcertBook = (documentId: number): void =>
    (onOpenNcertPage ?? requestReader)({ documentId, page: 1 })

  const pool = useMemo(
    () =>
      (bank ?? []).filter(
        (q) =>
          paperKind(q.paper) === paper && (view === 'Archive' || view === 'Bookmarks' || q.usable)
      ),
    [bank, paper, view]
  )

  const taggedInPool = pool.filter((q) => ncertTagFor(q.id)?.status === 'tagged').length
  // Reader deep link for a Mains/Essay/Sociology PYQ: the Prelims bank has
  // no such question, so show its bundled NCERT tag card instead of an
  // empty list (the click must not be a dead end).
  const deepMissing =
    initialQuestionId !== undefined &&
    bank !== null &&
    !bank.some((q) => q.id === initialQuestionId)

  if (!data)
    return (
      <Card className="flex max-w-xl flex-col gap-3">
        {error ? <p role="alert">{errorText}</p> : <p role="status">{text('loading')}</p>}
        <div className="flex gap-2">
          {error && <Button onClick={reload}>{text('retry')}</Button>}
          <Button onClick={onBack}>{text('backLab')}</Button>
        </div>
      </Card>
    )
  const journal = data

  if (sheet)
    return (
      <SheetMock
        sheet={sheet}
        hindi={hindi}
        solutionHindi={solutionHindi}
        onDone={(attempt) => {
          setSheet(null)
          if (!attempt) return
          update((j) => ({ history: [attempt, ...j.history] }))
          setView('History')
        }}
      />
    )

  function reset(): void {
    setRandom(null)
    setTest(null)
    setLimit(PAGE)
  }

  function clearFilters(): void {
    reset()
    setFilters(NO_FILTERS)
    setQuery('')
    setNcertOnly(false)
  }

  const [year, ...topics] = filters
  const term = query.trim().toLowerCase()
  const selected = term !== '' || filters.some(Boolean) || ncertOnly
  const filtered = pool.filter(
    (q) =>
      (!ncertOnly || ncertTagFor(q.id)?.status === 'tagged') &&
      (!year || String(q.year) === year) &&
      matches(q.paths, topics) &&
      (q.search.includes(term) || (journal.notes[q.id] ?? '').toLowerCase().includes(term))
  )
  function listed(): LabQuestion[] {
    if (test) return test.rows
    if (random) return random
    if (view === 'Bookmarks') return filtered.filter((q) => journal.saved.includes(q.id))
    if (view === 'Progress') return filtered.filter((q) => journal.answers[q.id])
    return selected || view === 'Archive' ? filtered : []
  }
  const results = listed()
  const picks = test?.picks ?? journal.answers
  const attempted = results.filter((q) => picks[q.id])
  const graded = attempted.filter((q) => keyFor(q))
  const correct = graded.filter((q) => picks[q.id] === keyFor(q)).length

  function startTest(): void {
    const rows = results.length ? results : pool
    if (!rows.length) return
    const n = Math.max(1, Math.min(200, Math.floor(Number(size)) || 1))
    const mins = Math.max(1, Math.min(240, Math.floor(Number(minutes)) || 1))
    setTest({
      rows: sampleSize(rows, n),
      end: nowMs() + mins * 60_000,
      picks: {},
      reviewing: false
    })
    setLimit(n)
  }

  function finishTest(): void {
    if (!test || test.reviewing) return
    const keys: Picks = {}
    for (const q of test.rows) {
      const key = CHOICES.find((c) => c === keyFor(q))
      if (key) keys[q.id] = key
    }
    const attempt: Attempt = {
      title: paper === 'GS' ? 'GS Paper I practice' : 'CSAT practice',
      at: nowMs(),
      ids: test.rows.map((q) => q.id),
      picks: test.picks,
      keys
    }
    update((j) => ({
      answers: { ...j.answers, ...attempt.picks },
      history: [attempt, ...j.history]
    }))
    setTest({ ...test, reviewing: true })
  }

  function answer(q: LabQuestion, choice: Choice): void {
    if (!test) {
      update((j) => ({ answers: { ...j.answers, [q.id]: choice } }))
      return
    }
    if (nowMs() >= test.end) {
      finishTest()
      return
    }
    setTest({
      ...test,
      picks:
        test.picks[q.id] === choice ? without(test.picks, q.id) : { ...test.picks, [q.id]: choice }
    })
  }

  // Real-paper sheet (specs/exam-paper-look.feature): the heading is derived
  // from the loaded set, so a filtered, random, shuffled or mixed-year set
  // says it is a practice set and never poses as the official booklet.
  // Marks and penalty print only when the question data carries them.
  const fmtMarks = (n: number): string => String(Math.round(n * 100) / 100)
  const years = Array.from(new Set(results.map((q) => q.year))).sort((a, b) => a - b)
  const singleYear = years.length === 1 ? years[0] : null
  const completePaper =
    singleYear !== null &&
    !test &&
    !random &&
    results.length === (paper === 'GS' ? 100 : 80) &&
    results.every((q, i) => q.number === i + 1)
  const allMarks = results.length > 0 && results.every((q) => q.marks !== null)
  const uniformMarks =
    allMarks && results.every((q) => q.marks === results[0].marks) ? results[0].marks : null
  const uniformNegative =
    results.length > 0 &&
    results.every(
      (q) => q.negative_marks !== null && q.negative_marks === results[0].negative_marks
    )
      ? results[0].negative_marks
      : null
  const paperSheet = {
    title:
      singleYear !== null
        ? tr(
            `Civil Services (Preliminary) Examination, ${singleYear}`,
            `सिविल सेवा (प्रारंभिक) परीक्षा, ${singleYear}`
          )
        : tr(
            'Civil Services (Preliminary) Examination — PYQ practice paper',
            'सिविल सेवा (प्रारंभिक) परीक्षा — PYQ अभ्यास प्रश्नपत्र'
          ),
    subtitle:
      paper === 'GS'
        ? tr('General Studies Paper-I', 'सामान्य अध्ययन प्रश्नपत्र-I')
        : tr('General Studies Paper-II (CSAT)', 'सामान्य अध्ययन प्रश्नपत्र-II (CSAT)'),
    note: completePaper
      ? tr(
          'Questions as imported in the app. The original booklet is the authoritative paper.',
          'प्रश्न ऐप में आयात किए गए रूप में हैं। मूल पुस्तिका ही आधिकारिक प्रश्नपत्र है।'
        )
      : singleYear !== null
        ? tr(
            `Practice set from the ${singleYear} paper — ${results.length} question${results.length === 1 ? '' : 's'} in this set, not the complete official booklet.`,
            `${singleYear} के प्रश्नपत्र से अभ्यास सेट — इस सेट में ${results.length} प्रश्न हैं, यह पूरी आधिकारिक पुस्तिका नहीं है।`
          )
        : tr(
            `Mixed previous-year questions (${years[0]}–${years[years.length - 1]}) assembled for practice — not an official UPSC paper.`,
            `मिश्रित पिछले वर्षों के प्रश्न (${years[0]}–${years[years.length - 1]}) अभ्यास के लिए जोड़े गए हैं — यह आधिकारिक UPSC प्रश्नपत्र नहीं है।`
          ),
    meta: [
      ...(test
        ? [
            {
              label: tr('Time Allowed', 'समय'),
              value: tr(`${minutes} minutes`, `${minutes} मिनट`)
            }
          ]
        : []),
      ...(allMarks
        ? [
            {
              label: tr('Maximum Marks', 'अधिकतम अंक'),
              value: fmtMarks(results.reduce((sum, q) => sum + (q.marks ?? 0), 0))
            }
          ]
        : [])
    ],
    instructions: [
      tr(
        `There ${results.length === 1 ? 'is' : 'are'} ${results.length} question${results.length === 1 ? '' : 's'} in this ${completePaper ? 'paper' : 'practice set'}.`,
        `इस ${completePaper ? 'प्रश्नपत्र' : 'अभ्यास सेट'} में ${results.length} प्रश्न हैं।`
      ),
      ...(uniformMarks !== null
        ? [
            tr(
              `Each question carries ${fmtMarks(uniformMarks)} marks.`,
              `प्रत्येक प्रश्न ${fmtMarks(uniformMarks)} अंक का है।`
            )
          ]
        : allMarks
          ? [
              tr(
                'Marks for each question are indicated against it.',
                'प्रत्येक प्रश्न के अंक उसके सामने दिए गए हैं।'
              )
            ]
          : []),
      tr(
        'Four alternatives are given for the answer to every question. Choose the one you consider correct.',
        'प्रत्येक प्रश्न के उत्तर के लिए चार विकल्प दिए गए हैं। जो सही लगे, उसे चुनें।'
      ),
      ...(uniformNegative !== null && uniformNegative > 0
        ? [
            tr(
              `There is a penalty (negative marking) of ${fmtMarks(uniformNegative)} marks for a wrong answer in this set.`,
              `इस सेट में गलत उत्तर पर ${fmtMarks(uniformNegative)} अंक की ऋणात्मक अंकन कटौती है।`
            )
          ]
        : [])
    ],
    footer:
      limit >= results.length
        ? completePaper
          ? tr('— End of paper —', '— प्रश्नपत्र समाप्त —')
          : tr('— End of this practice set —', '— अभ्यास सेट समाप्त —')
        : undefined
  }

  return (
    <section aria-label={text('heading')} className="flex max-w-5xl min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">
          {tr('PYQ practice lab', 'पीवाईक्यू अभ्यास')}
        </h1>
        <Button
          aria-pressed={solutionHindi}
          title={text('workedHelp')}
          onClick={() => update((j) => ({ hindi: !j.hindi }))}
        >
          {text(solutionHindi ? 'workedHindi' : 'workedEnglish')}
        </Button>
        <Button disabled={running} onClick={onBack}>
          {tr('Back to PYQ Lab', 'पीवाईक्यू लैब पर वापस')}
        </Button>
      </header>
      {error && (
        <div role="alert" className="flex items-center gap-3 rounded-lg border border-danger p-3">
          <p className="mr-auto text-sm text-danger">{errorText}</p>
          <Button onClick={reload}>{tr('Reload saved history', 'सहेजा इतिहास फिर खोलें')}</Button>
        </div>
      )}
      <nav aria-label={tr('Practice views', 'अभ्यास दृश्य')} className="flex flex-wrap gap-1">
        {VIEWS.map(([name, en, hi]) => (
          <Button
            key={name}
            variant={view === name ? 'secondary' : 'ghost'}
            aria-current={view === name ? 'page' : undefined}
            disabled={running}
            onClick={() => {
              clearFilters()
              setView(name)
            }}
          >
            {tr(en, hi)}
          </Button>
        ))}
      </nav>

      {view === 'Papers' && <OriginalPapers hindi={hindi} onOpen={setSheet} />}
      {view === 'History' && (
        <History
          history={journal.history}
          hindi={hindi}
          solutionHindi={solutionHindi}
          onDelete={(at) => update((j) => ({ history: j.history.filter((a) => a.at !== at) }))}
        />
      )}
      {view !== 'Papers' && view !== 'History' && (
        <>
          {bankError ? (
            <div className="flex items-center gap-3">
              <p role="alert">{tr('Could not load the questions.', 'प्रश्न नहीं खुले।')}</p>
              <Button onClick={() => setBankTry((n) => n + 1)}>
                {tr('Try again', 'फिर कोशिश करें')}
              </Button>
            </div>
          ) : !bank ? (
            <p role="status">{tr('Loading questions…', 'प्रश्न खुल रहे हैं…')}</p>
          ) : bank.length === 0 ? (
            <>
              <p>
                {tr(
                  'No Prelims questions yet. Import the PYQ dataset to start practising.',
                  'अभी प्रीलिम्स के प्रश्न नहीं हैं। अभ्यास शुरू करने के लिए PYQ डेटासेट आयात करें।'
                )}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  disabled={importing}
                  onClick={() => {
                    setImporting(true)
                    setImportFailed(false)
                    importPyq()
                      .then(() => {
                        setBank(null)
                        setBankTry((n) => n + 1)
                      })
                      .catch(() => setImportFailed(true))
                      .finally(() => setImporting(false))
                  }}
                >
                  {importing
                    ? tr('Importing…', 'आयात हो रहा है…')
                    : tr('Import PYQ dataset', 'PYQ डेटासेट आयात करें')}
                </Button>
                {importFailed && (
                  <p role="alert" className="text-sm text-danger">
                    {tr(
                      'The dataset could not be imported. Try again.',
                      'डेटासेट आयात नहीं हुआ। फिर कोशिश करें।'
                    )}
                  </p>
                )}
              </div>
              {deepMissing && initialQuestionId && (
                <DeepLinkTagCard
                  questionId={initialQuestionId}
                  tag={ncertTagFor(initialQuestionId)}
                  hindi={hindi}
                  onOpenNcert={openNcert}
                  onOpenNcertBook={openNcertBook}
                />
              )}
            </>
          ) : (
            <>
              <fieldset disabled={test !== null} className="min-w-0">
                <Card className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    {['GS', 'CSAT'].map((kind) => (
                      <Button
                        key={kind}
                        aria-pressed={paper === kind}
                        variant={paper === kind ? 'secondary' : 'ghost'}
                        onClick={() => {
                          clearFilters()
                          setPaper(kind)
                        }}
                      >
                        {kind === 'GS' ? 'GS Paper I' : 'CSAT Paper II'}
                      </Button>
                    ))}
                    <Button
                      aria-pressed={ncertOnly}
                      variant={ncertOnly ? 'secondary' : 'ghost'}
                      onClick={() => {
                        reset()
                        setNcertOnly(!ncertOnly)
                      }}
                    >
                      {tr(
                        `NCERT-tagged only (${taggedInPool})`,
                        `केवल NCERT-टैग किए (${taggedInPool})`
                      )}
                    </Button>
                  </div>
                  <input
                    type="search"
                    className={field}
                    aria-label={tr(
                      'Search questions, notes or topics',
                      'प्रश्न, नोट्स या विषय खोजें'
                    )}
                    placeholder={tr(
                      'Search questions, notes or topics',
                      'प्रश्न, नोट्स या विषय खोजें'
                    )}
                    value={query}
                    onChange={(e) => {
                      reset()
                      setQuery(e.target.value)
                    }}
                  />
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {FACETS.map(([en, hi], i) => {
                      const choices =
                        i === 0
                          ? pool.map((q) => String(q.year))
                          : pool
                              .filter((q) => !year || year === String(q.year))
                              .flatMap((q) => q.paths)
                              .filter((path) => matches([path], topics.slice(0, i - 1)))
                              .map((path) => path[i - 1])
                              .filter(Boolean)
                      return (
                        <select
                          key={en}
                          className={field}
                          aria-label={tr(en, hi)}
                          value={filters[i]}
                          onChange={(e) => {
                            reset()
                            setFilters(
                              filters.map((v, j) => (j < i ? v : j === i ? e.target.value : ''))
                            )
                          }}
                        >
                          <option value="">{tr(en, hi)}</option>
                          {Array.from(new Set(choices))
                            .sort()
                            .map((c) => (
                              <option key={c}>{c}</option>
                            ))}
                        </select>
                      )
                    })}
                  </div>
                  {view === 'Practice' && (
                    <div className="flex flex-wrap items-end gap-3 text-sm">
                      <label className="grid gap-1">
                        {tr('Questions', 'प्रश्न')}
                        <input
                          className={`${field} w-24`}
                          type="number"
                          min={1}
                          max={200}
                          value={size}
                          onChange={(e) => setSize(e.target.value)}
                        />
                      </label>
                      <label className="grid gap-1">
                        {tr('Minutes', 'मिनट')}
                        <input
                          className={`${field} w-24`}
                          type="number"
                          min={1}
                          max={240}
                          value={minutes}
                          onChange={(e) => setMinutes(e.target.value)}
                        />
                      </label>
                      <Button
                        variant="primary"
                        disabled={selected ? !results.length : !pool.length}
                        onClick={startTest}
                      >
                        {tr('Start timed test', 'समयबद्ध टेस्ट शुरू करें')}
                      </Button>
                      <Button
                        disabled={!pool.length}
                        onClick={() => {
                          clearFilters()
                          setRandom(sample(pool))
                        }}
                      >
                        {tr('Try random questions', 'यादृच्छिक प्रश्न देखें')}
                      </Button>
                    </div>
                  )}
                </Card>
              </fieldset>

              <p className="text-sm text-muted">
                {tr(
                  `NCERT page tags (machine draft, not owner-verified): ${ncertTagCounts().tagged} tagged · ${ncertTagCounts().noSource} with no NCERT source · ${ncertTagCounts().total} questions`,
                  `NCERT पृष्ठ टैग (मशीन मसौदा, मालिक-सत्यापित नहीं): ${ncertTagCounts().tagged} टैग किए गए · ${ncertTagCounts().noSource} बिना NCERT स्रोत · ${ncertTagCounts().total} प्रश्न`
                )}
              </p>
              {deepMissing && initialQuestionId && (
                <DeepLinkTagCard
                  questionId={initialQuestionId}
                  tag={ncertTagFor(initialQuestionId)}
                  hindi={hindi}
                  onOpenNcert={openNcert}
                  onOpenNcertBook={openNcertBook}
                />
              )}
              {test && (
                <div className="sticky top-0 z-10 flex items-center gap-3 rounded-lg border border-line bg-surface p-2">
                  {running ? (
                    <>
                      <Clock end={test.end} onEnd={finishTest} />
                      <span className="mr-auto text-sm">
                        {attempted.length}/{results.length} {tr('answered', 'उत्तर दिए')}
                      </span>
                      <Button onClick={reset}>{tr('Discard', 'रद्द करें')}</Button>
                      <Button variant="primary" onClick={finishTest}>
                        {tr('Submit', 'जमा करें')}
                      </Button>
                    </>
                  ) : (
                    <Button onClick={reset}>{tr('Finish review', 'समीक्षा समाप्त करें')}</Button>
                  )}
                </div>
              )}

              {view === 'Progress' && attempted.length > 0 && (
                <SubjectProgress rows={graded} picks={picks} hindi={hindi} />
              )}
              <p role="status" className="text-sm text-muted">
                {results.length} {tr('questions', 'प्रश्न')}
                {!running &&
                  attempted.length > 0 &&
                  ` · ${tr('Practice score', 'अभ्यास अंक')}: ${correct}/${graded.length} · ${
                    attempted.length - graded.length
                  } ${tr('unscored', 'बिना अंक')}`}
                {test?.reviewing &&
                  ` · ${results.length - attempted.length} ${tr('skipped', 'छोड़े गए')}`}
              </p>
              {view === 'Practice' && !selected && !random && !test && (
                <p className="text-muted">
                  {tr(
                    'Choose a filter, search, or try random questions.',
                    'फ़िल्टर चुनें, खोजें, या यादृच्छिक प्रश्न देखें।'
                  )}
                </p>
              )}
              {results.length > 0 && (
                <ExamPaper
                  ariaLabel={tr('Question paper', 'प्रश्नपत्र')}
                  title={paperSheet.title}
                  subtitle={paperSheet.subtitle}
                  note={paperSheet.note}
                  meta={paperSheet.meta}
                  instructionsHeading={tr('Instructions', 'निर्देश')}
                  instructions={paperSheet.instructions}
                  footer={paperSheet.footer}
                >
                  {results.slice(0, limit).map((q, i) => (
                    <QuestionCard
                      key={q.id}
                      q={q}
                      position={i + 1}
                      marksLabel={
                        allMarks && uniformMarks === null && q.marks !== null
                          ? fmtMarks(q.marks)
                          : undefined
                      }
                      pick={picks[q.id]}
                      running={running}
                      reviewing={test?.reviewing ?? false}
                      hindi={hindi}
                      saved={journal.saved.includes(q.id)}
                      note={journal.notes[q.id] ?? ''}
                      onAnswer={(choice) => answer(q, choice)}
                      onRetry={() => update((j) => ({ answers: without(j.answers, q.id) }))}
                      onSave={() =>
                        update((j) => ({
                          saved: j.saved.includes(q.id)
                            ? j.saved.filter((id) => id !== q.id)
                            : [...j.saved, q.id]
                        }))
                      }
                      onNote={(text) =>
                        update((j) => {
                          const notes = { ...j.notes }
                          if (text.trim()) notes[q.id] = text
                          else delete notes[q.id]
                          return { notes }
                        })
                      }
                      onOpenNcert={openNcert}
                      onOpenNcertBook={openNcertBook}
                    />
                  ))}
                </ExamPaper>
              )}
              {limit < results.length && (
                <Button onClick={() => setLimit(limit + PAGE)}>
                  {tr('Show more', 'और दिखाएँ')}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

/**
 * Tag card for a reader deep link whose question is outside the Prelims
 * practice bank (Mains/Essay/Sociology): the bundled NCERT reference and
 * the same exact-page jump as a Prelims card, said plainly.
 */
function DeepLinkTagCard({
  questionId,
  tag,
  hindi,
  onOpenNcert,
  onOpenNcertBook
}: {
  questionId: string
  tag: NcertPageTag | undefined
  hindi: boolean
  onOpenNcert: (tag: NcertPageTag) => Promise<NcertJumpResult>
  onOpenNcertBook: (documentId: number) => void
}): React.JSX.Element {
  const [jump, setJump] = useState<NcertJumpResult>(null)
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  return (
    <article
      aria-label={pyqLabel(questionId)}
      className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-surface p-4 text-sm"
    >
      <p>
        <b>{pyqLabel(questionId)}</b>
        {' · '}
        {tr(
          'This question is not in the Prelims practice bank, so its text is not shown here. Its bundled NCERT page tag is:',
          'यह प्रश्न प्रीलिम्स अभ्यास बैंक में नहीं है, इसलिए उसका पाठ यहाँ नहीं दिखता। उसका बंडल NCERT पृष्ठ टैग है:'
        )}
      </p>
      {!tag ? (
        <p>
          {tr(
            'No bundled NCERT tag for this question.',
            'इस प्रश्न के लिए कोई बंडल NCERT टैग नहीं है।'
          )}
        </p>
      ) : (
        <>
          <p>
            <b>{tr('NCERT source', 'NCERT स्रोत')}</b>
            {' · '}
            {tag.subject}
            {' · '}
            {tag.owner_verified
              ? tr('Owner-verified', 'मालिक-सत्यापित')
              : tr('Machine draft — not owner-verified', 'मशीन मसौदा — मालिक-सत्यापित नहीं')}
          </p>
          <p>{ncertReference(tag, hindi)}</p>
          {tag.anchor_short && (
            <p lang="en" className="text-muted">
              “{tag.anchor_short}”
            </p>
          )}
          <p>
            <b>
              {tag.status === 'tagged'
                ? tr('Why this page matters: ', 'यह पृष्ठ क्यों महत्वपूर्ण है: ')
                : tr('Why no source: ', 'स्रोत क्यों नहीं: ')}
            </b>
            <span lang="en">{tag.match_reason}</span>
          </p>
          {tag.status === 'tagged' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void onOpenNcert(tag).then(setJump)}>
                {tr(
                  `Open NCERT page ${tag.pdf_page} in the reader`,
                  `रीडर में NCERT पृष्ठ ${tag.pdf_page} खोलें`
                )}
              </Button>
              {jump?.bookId !== undefined && (
                <Button onClick={() => onOpenNcertBook(jump.bookId!)}>
                  {tr('Open the book (page not exact)', 'पुस्तक खोलें (पृष्ठ सटीक नहीं)')}
                </Button>
              )}
            </div>
          )}
          {jump && (
            <p role="status" className="text-muted">
              {jump.text}
            </p>
          )}
        </>
      )}
    </article>
  )
}

function SubjectProgress({
  rows,
  picks,
  hindi
}: {
  rows: LabQuestion[]
  picks: Picks
  hindi: boolean
}): React.JSX.Element {
  const subjects = Array.from(new Set(rows.map((q) => q.paths[0][0]))).sort()
  return (
    <Card className="flex flex-col gap-2 text-sm">
      <h2 className="font-semibold">
        {hindi ? 'विषय के अनुसार अभ्यास अंक' : 'Practice score by subject'}
      </h2>
      {subjects.length === 0 && (
        <p className="text-muted">
          {hindi
            ? 'अभी कोई उत्तर अंकित नहीं है। केवल आपके सत्यापित उत्तरों पर अंक मिलते हैं।'
            : 'Nothing is scored yet. Only questions whose answer you verified are scored.'}
        </p>
      )}
      {subjects.map((subject) => {
        const own = rows.filter((q) => q.paths[0][0] === subject)
        return (
          <p key={subject}>
            {subject}: {own.filter((q) => picks[q.id] === keyFor(q)).length}/{own.length}
          </p>
        )
      })}
    </Card>
  )
}

/** Paper option row for a Prelims question: (a) text, picked = shaded + bold. */
function paperOptionClass(state: 'idle' | 'picked' | 'correct' | 'wrong'): string {
  const base =
    'flex min-h-10 w-full items-start gap-2 rounded-[2px] px-2 py-1.5 text-left text-[1.0625rem] leading-relaxed whitespace-pre-line break-words disabled:opacity-100'
  if (state === 'correct') return `${base} bg-[#e2f0e4] font-semibold text-[#14532d]`
  if (state === 'wrong') return `${base} bg-[#fbe7e4] font-semibold text-[#7f1d1d]`
  if (state === 'picked') return `${base} bg-[#efe9d6] font-semibold`
  return `${base} hover:bg-[#f5f0df]`
}

function QuestionCard({
  q,
  position,
  marksLabel,
  pick,
  running,
  reviewing,
  hindi,
  saved,
  note,
  onAnswer,
  onRetry,
  onSave,
  onNote,
  onOpenNcert,
  onOpenNcertBook
}: {
  q: LabQuestion
  /** Number in this paper set; the original year/Q number stays as provenance. */
  position: number
  /** Printed at the right margin only when marks vary across the set. */
  marksLabel?: string
  pick?: Choice
  running: boolean
  reviewing: boolean
  hindi: boolean
  saved: boolean
  note: string
  onAnswer: (choice: Choice) => void
  onRetry: () => void
  onSave: () => void
  onNote: (text: string) => void
  onOpenNcert: (tag: NcertPageTag) => Promise<NcertJumpResult>
  onOpenNcertBook: (documentId: number) => void
}): React.JSX.Element {
  const [jump, setJump] = useState<NcertJumpResult>(null)
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const tag = ncertTagFor(q.id)
  const key = keyFor(q)
  const reveal = !running && (reviewing || pick !== undefined)
  const name = `${paperKind(q.paper)} ${q.year} Q${q.number}`
  return (
    <article
      aria-label={name}
      className="flex min-w-0 flex-col gap-2 border-b border-[#d8d2c0] py-4 last:border-b-0"
    >
      <div className="flex items-start gap-2 font-sans">
        <p className="mr-auto text-xs text-[#5c574a]">
          <b className="text-[#33302a]">{name}</b>
          {' · '}
          {q.inferred && `${tr('Suggested topic', 'सुझाया विषय')}: `}
          {q.paths.map((path) => path.join(' › ')).join(' · ')}
          {q.recovered && ` · ${tr('OCR draft, check the source', 'ओसीआर मसौदा, स्रोत देखें')}`}
        </p>
        <button
          type="button"
          aria-label={`${tr('Bookmark', 'सहेजें')} ${name}`}
          aria-pressed={saved}
          className="min-h-8 shrink-0 px-1 text-lg leading-none text-[#5c574a] hover:text-[#191919]"
          onClick={onSave}
        >
          {saved ? '★' : '☆'}
        </button>
      </div>
      {q.usable ? (
        <>
          <div className="flex min-w-0 items-start gap-2 text-[1.0625rem] leading-relaxed">
            <span className="shrink-0 font-bold">{position}.</span>
            <p className="min-w-0 flex-1 whitespace-pre-line break-words">
              {cleanPaperText(q.stem)}
            </p>
            {marksLabel && (
              <span
                aria-label={`${marksLabel} ${tr('marks', 'अंक')}`}
                className="shrink-0 pl-2 font-bold tabular-nums"
              >
                {marksLabel}
              </span>
            )}
          </div>
          <div className="grid pl-6">
            {q.options.map((option, i) => {
              const choice = CHOICES[i]
              const state =
                reveal && key === choice
                  ? 'correct'
                  : reveal && pick === choice && key
                    ? 'wrong'
                    : pick === choice
                      ? 'picked'
                      : 'idle'
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={pick === choice}
                  disabled={reveal}
                  className={paperOptionClass(state)}
                  onClick={() => onAnswer(choice)}
                >
                  <span className="shrink-0">({choice})</span>{' '}
                  <span className="min-w-0">
                    {cleanPaperText(option).replace(/^\([a-d]\)\s*/, '')}
                  </span>
                </button>
              )
            })}
          </div>
          {reveal && (
            <p className="pl-6 font-sans text-sm font-semibold text-[#33302a]">
              {pick === undefined && `${tr('Skipped', 'छोड़ा गया')}. `}
              {!key
                ? tr(
                    'No verified key, so this is unscored.',
                    'सत्यापित कुंजी नहीं है, इसलिए अंक नहीं।'
                  )
                : pick === key
                  ? tr('Correct', 'सही')
                  : `${tr('Your verified answer', 'आपका सत्यापित उत्तर')}: ${key.toUpperCase()}`}
            </p>
          )}
          {reveal && !reviewing && (
            <div className="pl-6 font-sans">
              <Button onClick={onRetry}>{tr('Try again', 'फिर हल करें')}</Button>
            </div>
          )}
        </>
      ) : (
        <p className="whitespace-pre-wrap break-words pl-6 text-[1.0625rem] leading-relaxed">
          <span className="-ml-6 font-bold">{position}. </span>
          {q.raw_text || q.stem || tr('No readable text.', 'पढ़ने योग्य पाठ नहीं।')}
          <br />
          <b>{tr('Needs review before practice.', 'अभ्यास से पहले समीक्षा ज़रूरी है।')}</b>
        </p>
      )}
      {!running && tag && (
        <div className="ml-6 flex flex-col gap-1 rounded border border-dashed border-[#b8b09a] bg-[#f7f3e6] p-3 font-sans text-sm text-[#33302a]">
          <p>
            <b>{tr('NCERT source', 'NCERT स्रोत')}</b>
            {' · '}
            {tag.subject}
            {' · '}
            {tag.owner_verified
              ? tr('Owner-verified', 'मालिक-सत्यापित')
              : tr('Machine draft — not owner-verified', 'मशीन मसौदा — मालिक-सत्यापित नहीं')}
          </p>
          <p>{ncertReference(tag, hindi)}</p>
          {tag.anchor_short && (
            <p lang="en" className="text-[#5c574a]">
              “{tag.anchor_short}”
            </p>
          )}
          <p>
            <b>
              {tag.status === 'tagged'
                ? tr('Why this page matters: ', 'यह पृष्ठ क्यों महत्वपूर्ण है: ')
                : tr('Why no source: ', 'स्रोत क्यों नहीं: ')}
            </b>
            <span lang="en">{tag.match_reason}</span>
          </p>
          {tag.status === 'tagged' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void onOpenNcert(tag).then(setJump)}>
                {tr(
                  `Open NCERT page ${tag.pdf_page} in the reader`,
                  `रीडर में NCERT पृष्ठ ${tag.pdf_page} खोलें`
                )}
              </Button>
              {jump?.bookId !== undefined && (
                <Button onClick={() => onOpenNcertBook(jump.bookId!)}>
                  {tr('Open the book (page not exact)', 'पुस्तक खोलें (पृष्ठ सटीक नहीं)')}
                </Button>
              )}
            </div>
          )}
          {jump && (
            <p role="status" className="text-[#5c574a]">
              {jump.text}
            </p>
          )}
        </div>
      )}
      {!running && (
        <details className="ml-6 font-sans text-sm text-[#33302a]">
          <summary className="cursor-pointer">
            {tr('My notes and source', 'मेरे नोट्स और स्रोत')}
          </summary>
          <textarea
            aria-label={`${tr('Notes for', 'नोट्स')} ${name}`}
            className="mt-2 w-full rounded border border-[#b8b09a] bg-white p-2 text-[#191919]"
            rows={3}
            maxLength={4000}
            defaultValue={note}
            onBlur={(e) => {
              if (e.target.value !== note) onNote(e.target.value)
            }}
          />
          <p className="break-all text-[#5c574a]">
            {tr('Page', 'पृष्ठ')} {q.page ?? '?'} ·{' '}
            {q.source_url ?? tr('unknown source', 'स्रोत अज्ञात')}
          </p>
        </details>
      )}
    </article>
  )
}

function MockLine({
  result,
  total,
  tr
}: {
  result: MockResult
  total: number
  tr: (en: string, hi: string) => string
}): React.JSX.Element {
  const { correct, wrong, blank, seconds, marks, max, qualifying } = result
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part, i) => (i === 0 ? String(part) : String(part).padStart(2, '0')))
    .join(':')
  return (
    <span className="block text-sm">
      {marks === null
        ? `${tr('Answered', 'उत्तर दिए')} ${total - blank}`
        : `${tr('Marks', 'अंक')} ${marks}/${max} · ${correct} ${tr('correct', 'सही')} · ${wrong} ${tr('wrong', 'गलत')}`}
      {' · '}
      {blank} {tr('blank', 'खाली')} · {tr('Time', 'समय')} {time}
      {qualifying !== null &&
        marks !== null &&
        ` · ${tr('Qualifying', 'अर्हक')} 33% = ${qualifying}/${max}: ${
          marks >= qualifying ? tr('cleared', 'पार') : tr('below', 'कम')
        }`}
    </span>
  )
}

function History({
  history,
  hindi,
  solutionHindi,
  onDelete
}: {
  history: Attempt[]
  hindi: boolean
  solutionHindi: boolean
  onDelete: (at: number) => void
}): React.JSX.Element {
  const [ranked, setRanked] = useState(false)
  const [asking, setAsking] = useState<number | null>(null)
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const accuracy = (a: Attempt): number => {
    const s = score(a)
    return s.correct / s.graded
  }
  const rows = ranked
    ? history.filter((a) => score(a).graded > 0).sort((a, b) => accuracy(b) - accuracy(a))
    : history
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button aria-pressed={ranked} onClick={() => setRanked(!ranked)}>
          {tr('Rank by accuracy', 'सटीकता के क्रम में')}
        </Button>
      </div>
      {rows.length === 0 && (
        <p className="text-muted">
          {ranked
            ? tr('No scored attempts yet.', 'अभी कोई अंकित प्रयास नहीं।')
            : tr('No attempts yet.', 'अभी कोई प्रयास नहीं।')}
        </p>
      )}
      {rows.map((a) => {
        const s = score(a)
        const mock = mockResult(a)
        return (
          <Card key={a.at} className="flex flex-col gap-2">
            <details>
              <summary className="cursor-pointer">
                <b>{a.title}</b> · {new Date(a.at).toLocaleString()} ·{' '}
                {s.graded
                  ? `${tr('Practice score', 'अभ्यास अंक')} ${s.correct}/${s.graded}`
                  : tr('Not scored', 'अंक नहीं')}{' '}
                · {s.skipped} {tr('skipped', 'छोड़े गए')} · {s.unscored}{' '}
                {tr('unscored', 'बिना अंक')}
                {mock && <MockLine result={mock} total={a.ids.length} tr={tr} />}
              </summary>
              <SheetReview attempt={a} hindi={hindi} solutionHindi={solutionHindi} />
            </details>
            <div>
              {asking === a.at ? (
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    onClick={() => {
                      setAsking(null)
                      onDelete(a.at)
                    }}
                  >
                    {tr('Delete permanently', 'हमेशा के लिए हटाएँ')}
                  </Button>
                  <Button onClick={() => setAsking(null)}>{tr('Keep', 'रखें')}</Button>
                </div>
              ) : (
                <Button
                  aria-label={`${tr('Delete attempt', 'प्रयास हटाएँ')}: ${a.title}`}
                  onClick={() => setAsking(a.at)}
                >
                  {tr('Delete attempt', 'प्रयास हटाएँ')}
                </Button>
              )}
            </div>
          </Card>
        )
      })}
    </div>
  )
}
