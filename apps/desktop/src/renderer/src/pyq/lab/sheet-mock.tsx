import { lazy, Suspense, useState } from 'react'
import { Button } from '../../components/ui/button'
import { bookletKeys, officialPicks } from './booklet-keys'
import { Clock } from './clock'
import { CHOICES, nowMs, type Attempt, type Choice, type MockPaper, type Picks } from './lab-model'
import { SheetReview } from './sheet-review'

const BookletViewer = lazy(() => import('../booklet-viewer'))

export type Sheet = {
  title: string
  bytes: ArrayBuffer
  /** Pinned booklet id. A private PDF has none and is never scored. */
  book?: string
  count: number
  minutes: number
}

const PENALTIES = [
  ['1/3', '⅓ (UPSC)', 1 / 3],
  ['1/4', '¼', 1 / 4],
  ['1/2', '½', 1 / 2],
  ['0', '0', 0]
] as const

/** A PDF beside an answer sheet. Nothing is recorded until the owner starts and submits. */
export function SheetMock({
  sheet,
  hindi,
  solutionHindi,
  onDone
}: {
  sheet: Sheet
  hindi: boolean
  solutionHindi: boolean
  onDone: (attempt?: Attempt) => void
}): React.JSX.Element {
  const { title, bytes, book, count, minutes } = sheet
  const [picks, setPicks] = useState<Picks>({})
  const [end, setEnd] = useState<number | null>(null)
  const [study, setStudy] = useState(false)
  const [penalty, setPenalty] = useState<string>(PENALTIES[0][0])
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const ids = Array.from({ length: count }, (_, i) => `${book ?? 'PDF'}-${i + 1}`)
  const scored = Boolean(book && bookletKeys[book])

  function submit(): void {
    const at = nowMs()
    const limit = minutes * 60
    const paper: MockPaper = book ? (book.startsWith('gs') ? 'gs' : 'csat') : 'other'
    const seconds = end === null ? 0 : Math.round((at - end) / 1000) + limit
    onDone({
      title,
      at,
      ids,
      picks,
      keys: book ? officialPicks(book) : {},
      mock: {
        paper,
        penalty: PENALTIES.find(([value]) => value === penalty)?.[2] ?? 1 / 3,
        seconds: Math.max(0, Math.min(limit, seconds))
      }
    })
  }

  function choose(id: string, choice: Choice): void {
    if (end === null) return
    if (nowMs() >= end) return submit()
    const next = { ...picks }
    if (next[id] === choice) delete next[id]
    else next[id] = choice
    setPicks(next)
  }

  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{title}</h1>
        {end === null ? (
          <>
            <Button onClick={() => onDone()}>{tr('Back', 'वापस')}</Button>
            {book && (
              <Button aria-pressed={study} onClick={() => setStudy(!study)}>
                {study
                  ? tr('Close solutions', 'हल बंद करें')
                  : tr('Study & review', 'अध्ययन और हल')}
              </Button>
            )}
            {scored && (
              <label className="flex items-center gap-2 text-sm">
                {tr('Negative marking', 'ऋणात्मक अंकन')}
                <select
                  className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
                  value={penalty}
                  onChange={(e) => setPenalty(e.target.value)}
                >
                  {PENALTIES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button
              variant="primary"
              disabled={study}
              onClick={() => setEnd(nowMs() + minutes * 60_000)}
            >
              {tr(`Start · ${minutes} min`, `शुरू करें · ${minutes} मिनट`)}
            </Button>
          </>
        ) : (
          <>
            <Clock end={end} onEnd={submit} />
            <Button onClick={() => onDone()}>{tr('Discard', 'रद्द करें')}</Button>
            <Button variant="primary" onClick={submit}>
              {tr('Submit', 'जमा करें')} · {Object.keys(picks).length}/{count}
            </Button>
          </>
        )}
      </header>
      <p className="text-sm text-muted">
        {scored
          ? tr(
              'Practice score from the UPSC final key for Series A. Review it in History.',
              'शृंखला A की यूपीएससी अंतिम कुंजी से अभ्यास अंक। समीक्षा इतिहास में देखें।'
            )
          : tr(
              'Not scored. Your responses are kept in History.',
              'अंक नहीं जुड़ेंगे। आपके उत्तर इतिहास में रहेंगे।'
            )}
      </p>
      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          <Suspense fallback={<p>{tr('Opening the paper…', 'प्रश्नपत्र खुल रहा है…')}</p>}>
            <BookletViewer
              bytes={bytes}
              unverified={!book}
              note={tr('Mark answers on the sheet.', 'उत्तर शीट पर अंकित करें।')}
            />
          </Suspense>
        </div>
        <div
          role="region"
          aria-label={tr('Answer sheet', 'उत्तर शीट')}
          tabIndex={0}
          className="max-h-[70vh] self-start overflow-auto rounded-[2px] border border-[#d8d2c0] bg-[#fffdf4] p-3 text-[#191919] shadow-[0_2px_14px_rgb(0_0_0/0.35)] lg:sticky lg:top-2 [&_.text-muted]:text-[#5c574a]"
        >
          {study ? (
            <SheetReview
              study
              hindi={hindi}
              solutionHindi={solutionHindi}
              attempt={{ title, at: 0, ids, picks: {}, keys: {} }}
            />
          ) : (
            ids.map((id, i) => (
              <div
                key={id}
                role="group"
                aria-label={tr(`Question ${i + 1}`, `प्रश्न ${i + 1}`)}
                className="flex items-center gap-1 py-0.5 text-sm"
              >
                <span className="w-8 font-semibold tabular-nums">{i + 1}</span>
                {CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    disabled={end === null}
                    aria-pressed={picks[id] === choice}
                    aria-label={`${i + 1} ${choice.toUpperCase()}`}
                    className={`h-9 w-9 shrink-0 rounded-full border text-sm font-semibold disabled:opacity-50 ${
                      picks[id] === choice
                        ? 'border-[#191919] bg-[#191919] text-[#fffdf4]'
                        : 'border-[#8a8474] bg-transparent text-[#191919] hover:bg-[#efe9d6]'
                    }`}
                    onClick={() => choose(id, choice)}
                  >
                    {choice.toUpperCase()}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  )
}
