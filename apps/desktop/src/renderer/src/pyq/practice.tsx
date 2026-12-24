import { useEffect, useMemo, useState } from 'react'
import { getPyqQuestions, getSyllabusTree, type PyqPaper, type SyllabusNode } from '../api/client'
import { Booklets, SheetReview } from './booklets'
import { Clock, PdfMock } from './mock'
import { useJournal } from './journal'
import { recover, infer, sampleSize, score, type Attempt, keyFor, matches, paperKind, sample } from './practice-model'
import './practice.css'

async function loadBank(papers: PyqPaper[]) {
  const [tree, groups] = await Promise.all([
    getSyllabusTree(),
    Promise.all(papers.filter(p => p.phase === 'prelims')
      .map(p => getPyqQuestions(p.phase, p.year, p.paper)))
  ])
  const index = new Map<string, string[]>()
  function visit(nodes: SyllabusNode[], parent: string[]): void {
    for (const node of nodes) {
      const path = [...parent, node.title]
      index.set(node.id, path.slice(-3))
      visit(node.children, path)
    }
  }
  visit(tree, [])
  return groups.flat()
    .map(source => {
      const draft = source.status === 'failed' ? recover(source.raw_text) : null
      const q = draft ? { ...source, ...draft } : source
      const paths = (q.tags ?? []).filter(t => t.status === 'accepted')
        .map(t => index.get(t.node_id) ?? [t.title])
      const inferred = !paths.length
      if (inferred) paths.push(infer(q.stem || q.raw_text || '', q.paper))
      const usable = !!draft || q.status !== 'failed' && q.options.length === 4 && !!q.stem.trim()
      const search = [q.id, q.raw_text, q.stem, ...q.options, ...paths.flat()].join(' ').toLowerCase()
      return { ...q, recovered: !!draft, paths, inferred, usable, search }
    })
}

type Bank = Awaited<ReturnType<typeof loadBank>>
type Picks = Record<string, string>
const letters = ['a', 'b', 'c', 'd']

export function Practice({ papers, close }: { papers: PyqPaper[]; close: () => void }) {
  const [bank, setBank] = useState<Bank>()
  const [error, setError] = useState(false)
  const { data, update, message } = useJournal()
  const { dark, hindi, answers, saved, history, notes } = data ?? {
    dark: true, hindi: false, answers: {} as Picks, saved: [] as string[],
    history: [] as Attempt[], notes: {} as Picks
  }
  const [minutes, setMinutes] = useState(120)
  const [size, setSize] = useState(100)
  const [end, setEnd] = useState(0)
  const [book, setBook] = useState<string>()
  const [pdf, setPdf] = useState<File>()
  const [rank, setRank] = useState(false)
  const [paper, setPaper] = useState('GS')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(['', '', '', ''])
  const [random, setRandom] = useState<Bank>()
  const [view, setView] = useState('Practice')
  const [test, setTest] = useState<Picks>()
  const [review, setReview] = useState(false)
  const [limit, setLimit] = useState(20)

  useEffect(() => {
    let active = true
    loadBank(papers).then(rows => {
      if (active) setBank(rows)
    }).catch(() => {
      if (active) setError(true)
    })
    return () => { active = false }
  }, [papers])

  const pool = useMemo(() => (bank ?? []).filter(q => paperKind(q.paper) === paper && (view === 'Archive' || view === 'Bookmarks' || q.usable)), [bank, paper, view])
  const [year, ...topics] = filters
  const term = query.trim().toLowerCase()
  const filtered = pool.filter(q => (!year || String(q.year) === year)
    && matches(q.paths, topics) && (q.search.includes(term) || notes[q.id]?.toLowerCase().includes(term)))
  const selected = term || filters.some(Boolean)
  const results = random ?? (view === 'Bookmarks' ? filtered.filter(q => saved.includes(q.id))
    : view === 'Progress' ? filtered.filter(q => answers[q.id])
    : selected || view === 'Archive' ? filtered : [])
  const picks = test ?? answers
  const attempted = results.filter(q => picks[q.id])
  const graded = attempted.filter(keyFor)
  const correct = graded.filter(q => picks[q.id] === keyFor(q)).length
  const testing = test !== undefined && !review

  function record(attempt: Attempt): void {
    update({ history: [attempt, ...history] })
  }

  function finish(): void {
    if (!test || review) return
    const keys: Picks = {}
    for (const q of results) {
      const key = keyFor(q)
      if (key) keys[q.id] = key
    }
    update({ answers: { ...answers, ...test }, history: [
      { title: paper, at: Date.now(), ids: results.map(q => q.id), picks: test, keys },
      ...history
    ] })
    setReview(true)
  }

  function reset(): void {
    setRandom(undefined)
    setLimit(20)
    setTest(undefined)
    setReview(false)
  }

  if (!data) return <div>{message || 'Loading practice…'} <button onClick={close}>Back</button></div>
  if (pdf) return <PdfMock file={pdf} book={book} hindi={hindi}
    count={book ? (book.startsWith('gs') ? 100 : 80) : size} minutes={book ? 120 : minutes} onDone={attempt => {
    if (attempt) { record(attempt); setView('History'); reset() }
    setBook(undefined)
    setPdf(undefined)
  }} />

  const tr = (en: string, hi: string): string => hindi ? hi : en
  const labels: Record<string, string> = { Practice: 'अभ्यास', Progress: 'प्रगति', Bookmarks: 'सहेजे गए',
    Archive: 'संग्रह', History: 'इतिहास', Year: 'वर्ष', Subject: 'विषय', Theme: 'थीम', Microtheme: 'उपविषय' }
  const accuracy = (a: Attempt): number => {
    const s = score(a)
    return s.graded ? s.correct / s.graded : -1
  }
  const attempts = rank ? history.filter(a => score(a).graded).sort((a,b) => accuracy(b) - accuracy(a)) : history
  return (
    <section className="pyq-practice" data-light={!dark}>
      <header>
        <strong>PYQ <span>{tr('Practice','अभ्यास')}</span></strong>
        <button disabled={testing} onClick={close}>{tr('Review corpus','प्रश्न समीक्षा')}</button>
        <button onClick={() => update({ hindi: !hindi })}>{hindi ? 'English' : 'हिन्दी'}</button>
        <button onClick={() => update({ dark: !dark })}>{dark ? tr('☼ Light','☼ उजला') : tr('☾ Dark','☾ गहरा')}</button>
      </header>
      <div className="practice-body">
        {message && <p role="status">{message}</p>}
        {!test && view === 'Practice' && <Booklets hindi={hindi} open={(file, id) => {
          setBook(id)
          setPdf(file)
        }} />}
        {error ? <p role="alert">Could not load papers or syllabus. Reopen practice to retry.</p>
          : !bank ? <p role="status">Loading papers…</p> : <>
          <fieldset disabled={!!test}>
            <nav>
              {['GS', 'CSAT'].map(kind =>
                <button key={kind} aria-pressed={paper === kind} onClick={() => {
                  reset()
                  setPaper(kind)
                  setFilters(['', '', '', ''])
                  setQuery('')
                }}>{kind} Paper {kind === 'GS' ? 'I' : 'II'}</button>)}
              <span>☑ CSE Only</span>
              {['Practice', 'Progress', 'Bookmarks', 'Archive', 'History'].map(name =>
                <button key={name} aria-pressed={view === name} onClick={() => {
                  reset()
                  setView(name)
                  setFilters(['', '', '', ''])
                  setQuery('')
                }}>{tr(name, labels[name])}</button>)}
            </nav>
            {view !== 'History' && <div className="practice-panel">
              <input type="search" placeholder={tr('Search questions, notes or topics...', 'प्रश्न, नोट्स या विषय खोजें')} aria-label="Search questions or topics"
                value={query} onChange={e => { reset(); setQuery(e.target.value) }} />
              <div className="facets">
                {['Year', 'Subject', 'Theme', 'Microtheme'].map((label, i) => {
                  const choices = i === 0 ? pool.map(q => String(q.year))
                    : pool.filter(q => !year || year === String(q.year))
                      .flatMap(q => q.paths).filter(path => matches([path], topics.slice(0, i - 1)))
                      .map(path => path[i - 1]).filter(Boolean)
                  return <select key={label} aria-label={label} value={filters[i]} onChange={e => {
                    reset()
                    setFilters(filters.map((v, j) => j < i ? v : j === i ? e.target.value : ''))
                  }}>
                    <option value="">{tr(label, labels[label])}</option>
                    {Array.from(new Set(choices)).sort().map(c => <option key={c}>{c}</option>)}
                  </select>
                })}
              </div>
              <span role="status">Results: <b>{results.length}</b></span>
              {!test && view !== 'Archive' && view !== 'Bookmarks' && <>
                <div className="config">
                  <label>{tr('Questions','प्रश्न')} <input type="number" min="1" max="200" value={size}
                    onChange={e => setSize(Math.max(1, Math.min(200, Math.floor(+e.target.value))))} /></label>
                  <label>{tr('Minutes','मिनट')} <input type="number" min="1" max="240" value={minutes}
                    onChange={e => setMinutes(Math.max(1, Math.min(240, Math.floor(+e.target.value))))} /></label>
                  <button disabled={!results.length && (view !== 'Practice' || !!selected)} onClick={() => {
                    const rows = results.length ? results : pool
                    if (!rows.length) return
                    setRandom(sampleSize(rows, size))
                    setEnd(Date.now() + minutes * 60000)
                    setTest({})
                    setLimit(size)
                  }}>{tr('Start timed mock','टेस्ट शुरू करें')}</button>
                  <label>{tr('My PDF','मेरी पीडीएफ')} <input type="file" accept="application/pdf"
                    onChange={e => setPdf(e.target.files?.[0])} /></label>
                </div>
              </>}
            </div>}
          </fieldset>
          {view === 'History' ? <>
            <button onClick={() => setRank(!rank)}>{rank ? tr('Chronological','तिथि क्रम') : tr('Personal leaderboard','व्यक्तिगत रैंकिंग')}</button>
            {!attempts.length && <p>{rank ? 'No graded attempts yet.' : 'No completed tests yet.'}</p>}
            {attempts.map((a, i) => {
              const summary = score(a)
              return <article key={a.at}><details>
                <summary>{i + 1}. {a.title} · {new Date(a.at).toLocaleString()} · {summary.graded ? tr('Practice score','अभ्यास अंक') + ' ' + summary.correct + '/' + summary.graded : tr('No graded answers','कोई उत्तर अंकित नहीं')}
                  {' · '}{summary.skipped} {tr('skipped','छोड़े गए')} · {summary.unscored} {tr('unscored','बिना अंक')}</summary>
                <SheetReview attempt={a} hindi={hindi} />
              </details></article>
            })}
          </> : <>
          {testing && <div className="countdown"><Clock end={end} finish={finish} />
            <button onClick={finish}>Submit · {attempted.length}/{results.length}</button></div>}
          {review && <button onClick={reset}>Return to practice</button>}
          {view === 'Progress' && !testing && <article>
            <h3>Accuracy by subject · latest responses</h3>
            {Array.from(new Set(attempted.map(q => q.paths[0][0]))).map(subject => {
              const rows = graded.filter(q => q.paths[0][0] === subject)
              return <p key={subject}>{subject} · {rows.filter(q => answers[q.id] === keyFor(q)).length}/{rows.length} verified</p>
            })}
          </article>}
          {!testing && (review || view === 'Progress' || attempted.length > 0) &&
            <p role="status">Practice score: {correct}/{graded.length} verified · {attempted.length - graded.length} unscored
              {review && ' · ' + (results.length - attempted.length) + ' skipped'}</p>}
          {!pool.length ? <p>No usable papers. Import or repair questions in Review corpus.</p>
            : !selected && !random && view === 'Practice' ?
              <p className="prompt">Pick a filter, or <button className="action"
                onClick={() => setRandom(sample(pool))}>try {Math.min(15, pool.length)} random questions</button></p>
              : !results.length && <p>No matching questions in {view}.</p>}
          {results.slice(0, limit).map(q => {
            const answer = picks[q.id]
            const reveal = !testing && (review || !!answer)
            const key = keyFor(q)
            const marked = saved.includes(q.id)
            return <article key={q.id}>
              <button className="mark" disabled={!!test && view === 'Bookmarks'} aria-label={'Bookmark ' + q.id} aria-pressed={marked}
                onClick={() => update({ saved: marked ? saved.filter(id => id !== q.id) : [...saved, q.id] })}>
                {marked ? '★' : '☆'}
              </button>
              <small>{q.inferred && 'Suggested · '}{q.paths.map(path => path.join(' › ')).join(' · ')} · UPSC CSE {q.year} · Q{q.number} · {q.recovered ? 'OCR draft · check source' : q.status}</small>
              {q.source_url && <details><summary>Source · page {q.page ?? 'unknown'}</summary>{q.source_url}<br />{q.source_sha256}</details>}
              {!q.usable ? <p style={{ whiteSpace: 'pre-wrap' }}>{q.raw_text || q.stem || 'No readable text'} · Needs review</p> : <>
              <h3>Q. {q.stem}</h3>
              {q.options.map((option, i) => {
                const choice = letters[i]
                return <button key={choice} className="choice" aria-pressed={answer === choice}
                  data-correct={reveal && key === choice} disabled={reveal}
                  onClick={() => {
                    if (testing && Date.now() >= end) return finish()
                    const next = { ...picks, [q.id]: choice }
                    if (testing) {
                      if (answer === choice) delete next[q.id]
                      setTest(next)
                    } else update({ answers: next })
                  }}>
                  <b>{choice.toUpperCase()}</b>{option}
                </button>
              })}
              {reveal && <p>{!answer ? 'Skipped. ' : ''}{key ?
                (answer === key ? 'Correct' : 'Verified answer: ' + key.toUpperCase()) : 'Unverified key · unscored'}</p>}
              {reveal && !review && <button onClick={() => {
                const next = { ...answers }
                delete next[q.id]
                update({ answers: next })
              }}>Retry</button>}
              </>}
              {!testing && <details><summary>{tr('My explanation / notes','मेरे नोट्स')}</summary>
                <textarea key={q.id} defaultValue={notes[q.id] || ''} placeholder="Add source-backed reasoning"
                  onBlur={e => update({ notes: { ...notes, [q.id]: e.target.value } })} />
              </details>}
            </article>
          })}
          {limit < results.length && <button onClick={() => setLimit(limit + 20)}>Show more</button>}
          </>}
          <footer>Local history · suggested subjects need review · only verified keys are scored.</footer>
        </>}
      </div>
    </section>
  )
}
