import { useEffect, useMemo, useState } from 'react'
import { getPyqQuestions, getSyllabusTree, type PyqPaper, type SyllabusNode } from '../api/client'
import { keyFor, matches, paperKind, sample } from './practice-model'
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
  return groups.flat().filter(q => q.status !== 'failed' && q.options.length === 4 && q.stem.trim())
    .map(q => {
      const paths = (q.tags ?? []).filter(t => t.status === 'accepted')
        .map(t => index.get(t.node_id) ?? [t.title])
      const search = [q.stem, ...q.options, ...paths.flat()].join(' ').toLowerCase()
      return { ...q, paths, search }
    })
}

type Bank = Awaited<ReturnType<typeof loadBank>>
type Picks = Record<string, string>
const letters = ['a', 'b', 'c', 'd']

export function Practice({ papers, close }: { papers: PyqPaper[]; close: () => void }) {
  const [bank, setBank] = useState<Bank>()
  const [error, setError] = useState(false)
  const [dark, setDark] = useState(true)
  const [paper, setPaper] = useState('GS')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(['', '', '', ''])
  const [random, setRandom] = useState<Bank>()
  const [saved, setSaved] = useState<string[]>([])
  const [view, setView] = useState('Practice')
  const [answers, setAnswers] = useState<Picks>({})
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

  const pool = useMemo(() => (bank ?? []).filter(q => paperKind(q.paper) === paper), [bank, paper])
  const [year, ...topics] = filters
  const term = query.trim().toLowerCase()
  const filtered = pool.filter(q => (!year || String(q.year) === year)
    && matches(q.paths, topics) && q.search.includes(term))
  const selected = term || filters.some(Boolean)
  const results = random ?? (view === 'Bookmarks' ? filtered.filter(q => saved.includes(q.id))
    : view === 'Progress' ? filtered.filter(q => answers[q.id])
    : selected ? filtered : [])
  const picks = test ?? answers
  const attempted = results.filter(q => picks[q.id])
  const graded = attempted.filter(keyFor)
  const correct = graded.filter(q => picks[q.id] === keyFor(q)).length
  const testing = test !== undefined && !review

  function reset(): void {
    setRandom(undefined)
    setLimit(20)
    setTest(undefined)
    setReview(false)
  }

  return (
    <section className="pyq-practice" data-light={!dark}>
      <header>
        <strong>PYQ <span>Practice</span></strong>
        <button onClick={close}>Review corpus</button>
        <button onClick={() => setDark(!dark)}>{dark ? '☼ Light' : '☾ Dark'}</button>
      </header>
      <div className="practice-body">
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
              {['Practice', 'Progress', 'Bookmarks'].map(name =>
                <button key={name} aria-pressed={view === name} onClick={() => {
                  reset()
                  setView(name)
                  setFilters(['', '', '', ''])
                  setQuery('')
                }}>{name}</button>)}
            </nav>
            <div className="practice-panel">
              <input type="search" placeholder="Search questions or topics..." aria-label="Search questions or topics"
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
                    <option value="">{label}</option>
                    {Array.from(new Set(choices)).sort().map(c => <option key={c}>{c}</option>)}
                  </select>
                })}
              </div>
              <span role="status">Results: <b>{results.length}</b></span>
              {!!results.length && !test && <button className="action" onClick={() => {
                setTest({})
                setLimit(results.length)
              }}>Attempt (Test)</button>}
            </div>
          </fieldset>
          {test && <button className="action" onClick={() => {
            if (review) {
              setTest(undefined)
              setReview(false)
              setLimit(20)
            } else {
              setAnswers({ ...answers, ...test })
              setReview(true)
            }
          }}>{review ? 'Return to practice' : 'Finish test'} · {attempted.length}/{results.length} attempted</button>}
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
                onClick={() => setSaved(marked ? saved.filter(id => id !== q.id) : [...saved, q.id])}>
                {marked ? '★' : '☆'}
              </button>
              <small>{q.paths.map(path => path.join(' › ')).join(' · ')} · UPSC CSE {q.year} · Q{q.number}</small>
              <h3>Q. {q.stem}</h3>
              {q.options.map((option, i) => {
                const choice = letters[i]
                return <button key={choice} className="choice" aria-pressed={answer === choice}
                  data-correct={reveal && key === choice} disabled={reveal}
                  onClick={() => (testing ? setTest : setAnswers)({ ...picks, [q.id]: choice })}>
                  <b>{choice.toUpperCase()}</b>{option}
                </button>
              })}
              {reveal && <p>{!answer ? 'Skipped. ' : ''}{key ?
                (answer === key ? 'Correct' : 'Verified answer: ' + key.toUpperCase()) : 'Unverified key · unscored'}</p>}
            </article>
          })}
          {limit < results.length && <button onClick={() => setLimit(limit + 20)}>Show more</button>}
          <footer>Progress and bookmarks last until you leave practice. Only verified answers are scored.</footer>
        </>}
      </div>
    </section>
  )
}
