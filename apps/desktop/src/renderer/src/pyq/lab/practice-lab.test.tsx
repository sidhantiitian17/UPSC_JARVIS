import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Journal } from './use-journal'
import { LocaleProvider } from '../../i18n/locale-context'
import { solutions } from './solutions'
import { PracticeLab } from './practice-lab'

vi.mock('../booklet-viewer', () => ({ default: () => <div aria-label="Synthetic pages" /> }))

type Req = { method: string; path: string; body?: unknown }
type Res = { status: number; body: unknown }

const question = (number: number, over: object = {}): object => ({
  id: `PRE-2024-GS1-00${number}`,
  phase: 'prelims',
  year: 2024,
  paper: 'gs-paper-1',
  number,
  page: 3,
  marks: 2,
  negative_marks: 0.67,
  stem: `Which rivers meet at place ${number}?`,
  options: ['One only', 'Two only', 'Three only', 'None'],
  raw_text: null,
  answer: 'a',
  answer_source: 'owner-verified',
  suggested_answer: null,
  status: 'verified',
  source_url: 'https://www.upsc.gov.in/x.pdf',
  source_sha256: 'a'.repeat(64),
  tags: [],
  ...over
})

let journal: Journal
let saved: Set<string>
let calls: Req[]
let override: ((req: Req) => Res | undefined) | undefined

beforeEach(() => {
  journal = { version: 0, saved: [], answers: {}, notes: {}, history: [], hindi: false }
  saved = new Set()
  calls = []
  override = undefined
  const api = async (req: Req): Promise<Res> => {
    calls.push(req)
    const special = override?.(req)
    if (special) return special
    if (req.path === '/pyq/lab/journal') {
      if (req.method === 'GET') return { status: 200, body: journal }
      const body = req.body as Journal
      if (body.version !== journal.version)
        return { status: 409, body: { detail: 'Practice changed in another window.' } }
      journal = { ...body, version: body.version + 1 }
      return { status: 200, body: { version: journal.version } }
    }
    if (req.path === '/pyq/lab/booklets')
      return { status: 200, body: ['gs25', 'gs24'].map((id) => ({ id, saved: saved.has(id) })) }
    const booklet = /^\/pyq\/lab\/booklets\/(\w+)\/(download|file)$/.exec(req.path)
    if (booklet?.[2] === 'download') {
      saved.add(booklet[1])
      return { status: 200, body: { id: booklet[1], saved: true } }
    }
    if (booklet) return { status: 200, body: { base64: btoa('%PDF-1.4 synthetic') } }
    if (req.path === '/pyq/papers')
      return { status: 200, body: [{ phase: 'prelims', year: 2024, paper: 'gs-paper-1' }] }
    if (req.path.startsWith('/pyq/questions'))
      return {
        status: 200,
        body: [question(1), question(2, { answer_source: 'official-key', status: 'parsed' })]
      }
    if (req.path === '/syllabus/tree') return { status: 200, body: [] }
    return { status: 404, body: null }
  }
  ;(window as unknown as { jarvis: object }).jarvis = { api }
})

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
  vi.useRealTimers()
})

const click = async (name: string | RegExp): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name }))
}

it('downloads only when asked, then scores the 2025 sheet and restores it after reopening', async () => {
  const view = render(<PracticeLab onBack={() => undefined} />)
  await screen.findByRole('button', { name: 'Download 2025 GS I' })
  expect(calls.filter((c) => c.path.includes('/booklets/'))).toEqual([])
  await click('Download 2025 GS I')
  await click('Open 2025 GS I')
  expect(await screen.findByRole('button', { name: '1 A' })).toBeDisabled()
  await click(/^Start · 120 min/)
  await click('1 B') // official key: B
  await click('2 B') // official key: A
  expect(screen.queryByText(/Correct/)).toBeNull()
  await click(/^Submit/)
  expect(await screen.findByText(/Practice score 1\/2/)).toHaveTextContent('98 skipped')
  await waitFor(() => expect(journal.history).toHaveLength(1))
  view.unmount()
  render(<PracticeLab onBack={() => undefined} />)
  await click('History')
  expect(await screen.findByText(/Practice score 1\/2/)).toBeInTheDocument()
})

it('never scores a booklet without an official key', async () => {
  saved.add('gs24')
  render(<PracticeLab onBack={() => undefined} />)
  await userEvent.selectOptions(await screen.findByLabelText('Year'), '2024')
  await click('Open 2024 GS I')
  await click(/^Start/)
  await click('1 B')
  await click(/^Submit/)
  await waitFor(() => expect(journal.history[0]?.keys).toEqual({}))
  expect(screen.getByText(/Not scored/)).toBeInTheDocument()
})

it('offers download again when the saved copy no longer matches', async () => {
  saved.add('gs25')
  override = (r) =>
    r.path.endsWith('/file')
      ? { status: 404, body: { detail: 'Booklet does not match the pinned edition.' } }
      : undefined
  render(<PracticeLab onBack={() => undefined} />)
  await click('Open 2025 GS I')
  expect(await screen.findByRole('alert')).toHaveTextContent('does not match')
  expect(screen.getByRole('button', { name: 'Download 2025 GS I' })).toBeEnabled()
})

it('hides feedback during a timed test and scores owner-verified answers only', async () => {
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await click('Start timed test')
  for (const n of [1, 2]) {
    const card = await screen.findByRole('article', { name: `GS 2024 Q${n}` })
    await userEvent.click(within(card).getByRole('button', { name: /One only/ }))
  }
  expect(screen.queryByText('Correct')).toBeNull()
  expect(screen.queryByText(/No verified key/)).toBeNull()
  await click('Submit')
  expect(await screen.findByText('Correct')).toBeInTheDocument()
  expect(screen.getByText(/No verified key/)).toBeInTheDocument()
  expect(screen.getByText(/Practice score: 1\/1 · 1 unscored · 0 skipped/)).toBeInTheDocument()
  await waitFor(() => expect(journal.history[0].keys).toEqual({ 'PRE-2024-GS1-001': 'a' }))
})

it('submits exactly once when the timer runs out', async () => {
  saved.add('gs25')
  render(<PracticeLab onBack={() => undefined} />)
  await click('Open 2025 GS I')
  await screen.findByRole('button', { name: /^Start/ })
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  act(() => screen.getByRole('button', { name: /^Start/ }).click())
  act(() => screen.getByRole('button', { name: '1 B' }).click())
  act(() => vi.advanceTimersByTime(120 * 60_000 + 5_000))
  vi.useRealTimers()
  await waitFor(() => expect(journal.history).toHaveLength(1))
  expect(journal.history[0].picks).toEqual({ 'gs25-1': 'b' })
  expect(await screen.findByText(/Practice score 1\/1/)).toBeInTheDocument()
})

it('keeps notes and bookmarks, and stops writing after a stale-window refusal', async () => {
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await userEvent.type(await screen.findByRole('searchbox'), 'place 1')
  await click('Bookmark GS 2024 Q1')
  await userEvent.click(await screen.findByText('My notes and source'))
  await userEvent.type(screen.getByLabelText('Notes for GS 2024 Q1'), 'Prayag')
  await userEvent.tab()
  await waitFor(() => expect(journal.notes).toEqual({ 'PRE-2024-GS1-001': 'Prayag' }))
  expect(journal.saved).toEqual(['PRE-2024-GS1-001'])

  journal = { ...journal, version: 50 } // another window saved
  await click('Bookmark GS 2024 Q1')
  expect(await screen.findByRole('alert')).toHaveTextContent('was not saved')
  const writes = calls.filter((c) => c.method === 'PUT').length
  await click('Bookmark GS 2024 Q1')
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(writes)
  await click('Reload saved history')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  await click('Bookmark GS 2024 Q1')
  await waitFor(() => expect(journal.version).toBe(51))
})

it('shows labelled bilingual working and deletes an attempt after confirmation', async () => {
  saved.add('gs24')
  journal.history = [{ title: 'Old', at: 5, ids: ['PDF-1'], picks: {}, keys: {} }]
  render(<PracticeLab onBack={() => undefined} />)
  await click('Worked solutions: English')
  await waitFor(() => expect(journal.hindi).toBe(true))
  expect(screen.getByRole('button', { name: 'Original papers' })).toBeVisible()
  await userEvent.selectOptions(await screen.findByLabelText('Year'), '2025')
  saved.add('cs25')
  await click('Download 2025 CSAT')
  await click('Open 2025 CSAT')
  await click('Study & review')
  expect(screen.getByText(/unofficial and may contain mistakes/)).toBeInTheDocument()
  expect(screen.getAllByText('Worked solution').length).toBeGreaterThan(0)
  expect(screen.getByText(solutions['cs25-25'][1])).toHaveAttribute('lang', 'hi')
  expect(screen.queryByText(solutions['cs25-25'][0])).not.toBeInTheDocument()
  await click('Back')
  await click('Worked solutions: Hindi')
  await waitFor(() => expect(journal.hindi).toBe(false))
  await click('History')
  await click('Delete attempt: Old')
  expect(journal.history).toHaveLength(1)
  await click('Delete permanently')
  await waitFor(() => expect(journal.history).toEqual([]))
})

it('takes a full mock with a chosen penalty and keeps the marks and time', async () => {
  saved.add('gs25')
  const view = render(<PracticeLab onBack={() => undefined} />)
  await click('Open 2025 GS I')
  expect(await screen.findByLabelText('Negative marking')).toHaveDisplayValue('⅓ (UPSC)')
  await userEvent.selectOptions(screen.getByLabelText('Negative marking'), '¼')
  await click(/^Start · 120 min/)
  expect(screen.queryByLabelText('Negative marking')).toBeNull()
  await click('1 B') // right
  await click('2 B') // wrong: the key is A
  await click(/^Submit/)
  expect(await screen.findByText(/Marks 1\.5\/200/)).toHaveTextContent('1 correct · 1 wrong')
  await waitFor(() =>
    expect(journal.history[0]?.mock).toMatchObject({ paper: 'gs', penalty: 0.25 })
  )
  view.unmount()
  render(<PracticeLab onBack={() => undefined} />)
  await click('History')
  expect(await screen.findByText(/Marks 1\.5\/200/)).toBeInTheDocument()
  expect(screen.queryByText(/Qualifying/)).toBeNull()
})

it('shows the CSAT qualifying line and no penalty for an unscored paper', async () => {
  saved.add('cs25')
  saved.add('gs24')
  override = (r) =>
    r.path === '/pyq/lab/booklets'
      ? { status: 200, body: ['cs25', 'gs24'].map((id) => ({ id, saved: true })) }
      : undefined
  render(<PracticeLab onBack={() => undefined} />)
  await click('Open 2025 CSAT')
  await click(/^Start/)
  await click('1 C')
  await click(/^Submit/)
  expect(await screen.findByText(/Qualifying 33% = 66\/200/)).toHaveTextContent('below')
  await click('Original papers')
  await userEvent.selectOptions(await screen.findByLabelText('Year'), '2024')
  await click('Open 2024 GS I')
  expect(screen.queryByLabelText('Negative marking')).toBeNull()
})

it('global EN-HI-EN changes Lab chrome, not saved worked-solution language, question text, or journal/network calls', async () => {
  journal.hindi = true
  const onBack = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PracticeLab onBack={onBack} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await click('Question practice')
  await userEvent.type(await screen.findByRole('searchbox'), 'place 1')
  expect(await screen.findByText('Which rivers meet at place 1?')).toBeVisible()
  const n = calls.length
  rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'PYQ अभ्यास लैब' })).toBeVisible()
  expect(screen.getByRole('searchbox', { name: 'प्रश्न, नोट्स या विषय खोजें' })).toHaveValue(
    'place 1'
  )
  expect(screen.getByText('Which rivers meet at place 1?')).toBeVisible()
  expect(screen.getByRole('button', { name: 'विस्तृत हल: हिन्दी' })).toBeVisible()
  expect(journal.hindi).toBe(true)
  expect(calls).toHaveLength(n)
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Worked solutions: Hindi' })).toBeVisible()
  expect(screen.getByRole('searchbox')).toHaveValue('place 1')
  expect(calls).toHaveLength(n)
  expect(journal.version).toBe(0)
})

it('localizes journal load refusal before preferences load without retrying or writing on locale change', async () => {
  override = (req) => (req.path === '/pyq/lab/journal' ? { status: 503, body: null } : undefined)
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PracticeLab onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load your practice history.'
  )
  rerender(view('hi'))
  expect(screen.getByRole('alert')).toHaveTextContent('अभ्यास इतिहास लोड नहीं हुआ।')
  expect(screen.getByRole('button', { name: 'फिर कोशिश करें' })).toBeVisible()
  rerender(view('en'))
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load your practice history.')
  expect(calls.filter((c) => c.path === '/pyq/lab/journal')).toEqual([
    { method: 'GET', path: '/pyq/lab/journal' }
  ])
})

it('shows the NCERT page tag beside a question, honestly labelled, and hides it while a test runs', async () => {
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  expect(
    await screen.findByText(/NCERT page tags \(machine draft, not owner-verified\): 1042 tagged/)
  ).toBeInTheDocument()
  await userEvent.type(screen.getByRole('searchbox'), 'place 1')
  const card = await screen.findByRole('article', { name: 'GS 2024 Q1' })
  expect(card).toHaveTextContent('Geography · Machine draft — not owner-verified')
  expect(
    within(card).getByText(
      'Class 11 · Fundamental of Physical Geography (kegy2) · kegy211.pdf · PDF page 6 · paragraph 2 · line 29'
    )
  ).toBeInTheDocument()
  expect(within(card).getByText(/Why this page matters:/)).toBeInTheDocument()
  await click('Start timed test')
  expect(screen.queryByText('NCERT source')).toBeNull()
  await click('Submit')
  expect(await screen.findByText('NCERT source')).toBeInTheDocument()
})

it('says plainly when a question has no NCERT source', async () => {
  override = (r) =>
    r.path.startsWith('/pyq/questions')
      ? {
          status: 200,
          body: [
            question(2, {
              id: 'PRE-2016-GS1-002',
              year: 2016,
              stem: 'Which index measures hunger?'
            })
          ]
        }
      : undefined
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await userEvent.type(await screen.findByRole('searchbox'), 'hunger')
  const card = await screen.findByRole('article', { name: 'GS 2016 Q2' })
  expect(within(card).getByText('No NCERT source found for this question.')).toBeInTheDocument()
  expect(card).toHaveTextContent('Why no source:')
  expect(card).toHaveTextContent('Global Hunger Index')
  expect(within(card).queryByText(/PDF page/)).toBeNull()
})

it('jumps from a PYQ to its exact NCERT page when the chapter PDF is in the library', async () => {
  override = (r) =>
    r.path === '/library/documents'
      ? {
          status: 200,
          body: [
            {
              id: 7,
              title: 'kegy211',
              path: '/ncert/class-11/kegy211.pdf',
              page_count: 20,
              scanned: false,
              chunks: 40,
              last_page: 1
            }
          ]
        }
      : undefined
  const opened: { documentId: number; page: number }[] = []
  render(
    <PracticeLab
      onBack={() => undefined}
      initialQuestionId="PRE-2024-GS1-001"
      onOpenNcertPage={(request) => opened.push(request)}
    />
  )
  const card = await screen.findByRole('article', { name: 'GS 2024 Q1' })
  await userEvent.click(
    within(card).getByRole('button', { name: 'Open NCERT page 6 in the reader' })
  )
  await waitFor(() => expect(opened).toEqual([{ documentId: 7, page: 6 }]))
})

it('never fakes the NCERT page when only the whole book, or nothing, is in the library', async () => {
  let docs: object[] = [
    {
      id: 8,
      title: 'Fundamental of Physical Geography',
      path: '/books/kegy2.pdf',
      page_count: 200,
      scanned: false,
      chunks: 400,
      last_page: 1
    }
  ]
  override = (r) => (r.path === '/library/documents' ? { status: 200, body: docs } : undefined)
  const opened: { documentId: number; page: number }[] = []
  render(
    <PracticeLab
      onBack={() => undefined}
      initialQuestionId="PRE-2024-GS1-001"
      onOpenNcertPage={(request) => opened.push(request)}
    />
  )
  const card = await screen.findByRole('article', { name: 'GS 2024 Q1' })
  await userEvent.click(
    within(card).getByRole('button', { name: 'Open NCERT page 6 in the reader' })
  )
  expect(await within(card).findByText(/chapter PDF kegy211\.pdf is not/)).toBeVisible()
  expect(opened).toEqual([])
  await userEvent.click(
    within(card).getByRole('button', { name: 'Open the book (page not exact)' })
  )
  expect(opened).toEqual([{ documentId: 8, page: 1 }])
  docs = []
  await userEvent.click(
    within(card).getByRole('button', { name: 'Open NCERT page 6 in the reader' })
  )
  expect(
    await within(card).findByText(/not in the library yet\. Import kegy211\.pdf/)
  ).toBeVisible()
  expect(opened).toHaveLength(1)
})

it('lists NCERT-tagged questions from one click, without a search first', async () => {
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await click(/NCERT-tagged only/)
  const card = await screen.findByRole('article', { name: 'GS 2024 Q1' })
  expect(
    within(card).getByRole('button', { name: 'Open NCERT page 6 in the reader' })
  ).toBeVisible()
})

it('shows a Mains tag card instead of an empty list when linked from the reader', async () => {
  override = (r) =>
    r.path === '/library/documents'
      ? {
          status: 200,
          body: [
            {
              id: 11,
              title: 'leps201',
              path: '/ncert/class-12/leps201.pdf',
              page_count: 30,
              scanned: false,
              chunks: 60,
              last_page: 1
            }
          ]
        }
      : undefined
  const opened: { documentId: number; page: number }[] = []
  render(
    <PracticeLab
      onBack={() => undefined}
      initialQuestionId="MAINS-2016-GS1-Q06"
      onOpenNcertPage={(request) => opened.push(request)}
    />
  )
  expect(await screen.findByText(/Mains 2016 GS-I Q6/)).toBeVisible()
  expect(screen.getByText(/leps201\.pdf · PDF page 21 · paragraph 3/)).toBeVisible()
  expect(screen.getByText(/not in the Prelims practice bank/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Open NCERT page 21 in the reader' }))
  await waitFor(() => expect(opened).toEqual([{ documentId: 11, page: 21 }]))
})

it('prints a practice set as a real paper sheet without posing as the booklet', async () => {
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await userEvent.type(await screen.findByRole('searchbox'), 'place 1')
  const sheet = await screen.findByRole('region', { name: 'Question paper' })
  expect(
    within(sheet).getByRole('heading', {
      name: 'Civil Services (Preliminary) Examination, 2024'
    })
  ).toBeVisible()
  expect(within(sheet).getByText('General Studies Paper-I')).toBeVisible()
  expect(
    within(sheet).getByText(/Practice set from the 2024 paper — 1 question in this set/)
  ).toBeVisible()
  expect(within(sheet).getByText(/not the complete official booklet/)).toBeVisible()
  expect(within(sheet).getByText('Maximum Marks: 2')).toBeVisible()
  expect(within(sheet).getByText('Each question carries 2 marks.')).toBeVisible()
  expect(within(sheet).getByText(/penalty \(negative marking\) of 0\.67 marks/)).toBeVisible()
  expect(within(sheet).getByText('1.')).toBeVisible()
  expect(within(sheet).getByRole('button', { name: '(a) One only' })).toBeVisible()
  expect(within(sheet).getByRole('button', { name: '(d) None' })).toBeVisible()
  expect(within(sheet).getByText('— End of this practice set —')).toBeVisible()
  // The NCERT proof stays on the sheet as a separate annotation.
  expect(within(sheet).getByText('NCERT source')).toBeVisible()
})

it('labels a mixed-year set as practice and prints no marks the data does not carry', async () => {
  override = (r) =>
    r.path.startsWith('/pyq/questions')
      ? {
          status: 200,
          body: [
            question(1, { marks: null, negative_marks: null }),
            question(2, {
              id: 'PRE-2023-GS1-002',
              year: 2023,
              marks: null,
              negative_marks: null,
              answer_source: 'official-key',
              status: 'parsed'
            })
          ]
        }
      : undefined
  render(<PracticeLab onBack={() => undefined} />)
  await click('Question practice')
  await userEvent.type(await screen.findByRole('searchbox'), 'rivers meet')
  const sheet = await screen.findByRole('region', { name: 'Question paper' })
  expect(within(sheet).getByRole('heading', { name: /PYQ practice paper/ })).toBeVisible()
  expect(within(sheet).getByText(/Mixed previous-year questions \(2023–2024\)/)).toBeVisible()
  expect(within(sheet).getByText(/not an official UPSC paper/)).toBeVisible()
  expect(within(sheet).queryByText(/Maximum Marks/)).toBeNull()
  expect(within(sheet).queryByText(/Each question carries/)).toBeNull()
  expect(within(sheet).queryByText(/negative marking/)).toBeNull()
  // Paper numbering is sequential; original provenance stays visible.
  expect(within(sheet).getByText('GS 2024 Q1')).toBeVisible()
  expect(within(sheet).getByText('GS 2023 Q2')).toBeVisible()
})

it('offers the dataset import in place when the practice bank is empty', async () => {
  let imported = false
  override = (req) => {
    if (req.path === '/pyq/import') {
      imported = true
      return { status: 200, body: { imported: 2 } }
    }
    if (!imported && req.path === '/pyq/papers') return { status: 200, body: [] }
    return undefined
  }
  render(<PracticeLab onBack={() => undefined} initialView="Practice" />)
  await userEvent.click(await screen.findByRole('button', { name: 'Import PYQ dataset' }))
  expect(await screen.findByText(/NCERT-tagged only/)).toBeInTheDocument()
  expect(calls.some((req) => req.path === '/pyq/import')).toBe(true)
})
