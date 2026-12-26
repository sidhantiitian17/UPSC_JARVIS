import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { onBankChange } from './bank-meta'
import type { ArchiveSlot } from './mains-archive-index'
import { LocaleProvider } from '../i18n/locale-context'
import { PaperImport } from './paper-import'

const gate = { requestReader: vi.fn() }
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => vi.unstubAllGlobals())

const url = 'https://www.upsc.gov.in/made-up.pdf'
const sha = 'c'.repeat(64)
const slot: ArchiveSlot = {
  slot: 'gs-2',
  label: 'Paper III · GS II',
  choice: '',
  year: 2021,
  state: 'historical-locator',
  source: { year: 2021, slot: 'gs-2', choice: '', title: 'Made-up', url, digest: null }
}
const item = {
  number: '1',
  page: 2,
  text: 'Discuss a made-up counci1.',
  marks: 10,
  word_limit: 150,
  timed: true,
  read_by_ocr: true,
  saved_id: null,
  topic_id: 'made.gs2',
  topic_title: 'Councils'
}
const paper = {
  document_id: 7,
  document_sha256: sha,
  title: 'paper',
  recorded_edition: false,
  questions: [item, { ...item, number: '3', marks: 20, timed: false, topic_id: null }],
  missing: [2],
  pages_without_text: []
}
const ref = { document_id: 7, year: 2021, paper: 'gs-2', choice: '', source_url: url }

function bridge(): ReturnType<typeof vi.fn> {
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path === '/library/documents') return { status: 200, body: [{ id: 7, title: 'paper' }] }
    if (path.endsWith('/preview')) return { status: 200, body: paper }
    return { status: 201, body: { id: 44 } }
  })
  vi.stubGlobal('jarvis', { api })
  return api
}

it('proposes questions, saves one only after comparing it, and tells the bank', async () => {
  const api = bridge()
  const changed = vi.fn()
  const stop = onBankChange(changed)
  const owner = userEvent.setup()
  render(<PaperImport slot={slot} />)
  await owner.click(screen.getByRole('button', { name: 'Import questions into my bank' }))
  await owner.selectOptions(await screen.findByLabelText('PDF of this paper'), '7')
  await owner.click(screen.getByRole('button', { name: 'Read questions' }))
  expect(await screen.findByText('Not found: question 2.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/questions/import/preview',
    body: ref
  })
  expect(screen.queryByRole('button', { name: 'Check question 3' })).not.toBeInTheDocument()
  expect(screen.getByText('The bank has timers for 10 and 15 marks only')).toBeVisible()
  await owner.click(screen.getByRole('button', { name: 'Check question 1' }))
  await owner.click(screen.getByRole('button', { name: 'Open page 2 of the PDF' }))
  expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 7, page: 2 })
  const save = screen.getByRole('button', { name: 'Save question 1' })
  const compared = screen.getByRole('checkbox')
  await owner.click(compared)
  expect(save).toBeEnabled()
  const text = screen.getByLabelText('Text of question 1')
  await owner.clear(text)
  await owner.type(text, 'Discuss a made-up council.')
  expect(save).toBeDisabled()
  await owner.click(compared)
  await owner.click(save)
  expect(await screen.findByText('Question 1 is in your bank.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/questions/import',
    body: {
      ...ref,
      document_sha256: sha,
      number: '1',
      page: 2,
      prompt: 'Discuss a made-up council.',
      topic: 'made.gs2',
      marks: 10,
      word_limit: 150,
      confirmed: true
    }
  })
  expect(changed).toHaveBeenCalledOnce()
  expect(screen.getByText('In your bank')).toBeVisible()
  stop()
})

it('asks for the official address when none is recorded', async () => {
  const api = bridge()
  const owner = userEvent.setup()
  render(<PaperImport slot={{ ...slot, state: 'not-indexed', source: null }} />)
  await owner.click(screen.getByRole('button', { name: 'Import questions into my bank' }))
  await owner.selectOptions(await screen.findByLabelText('PDF of this paper'), '7')
  const read = screen.getByRole('button', { name: 'Read questions' })
  expect(read).toBeDisabled()
  await owner.type(screen.getByLabelText('Official address of the PDF'), url)
  await owner.click(read)
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ body: ref }))
})

it('switches reviewed question import to Hindi and back without changing draft or checking it implicitly', async () => {
  const api = bridge()
  const mounted = render(
    <LocaleProvider locale="en">
      <PaperImport slot={slot} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Import questions into my bank' }))
  fireEvent.change(await screen.findByLabelText('PDF of this paper'), { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Read questions' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Check question 1' }))
  fireEvent.change(screen.getByLabelText('Text of question 1'), {
    target: { value: 'Exact corrected draft.' }
  })
  const count = api.mock.calls.length
  mounted.rerender(
    <LocaleProvider locale="hi">
      <PaperImport slot={slot} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('प्रश्न 1 का पाठ')).toHaveValue('Exact corrected draft.')
  expect(screen.getByLabelText(/प्रश्न 1 का विषय/)).toHaveValue('Councils')
  expect(screen.getByRole('button', { name: 'प्रश्न 1 सहेजें' })).toBeDisabled()
  expect(api.mock.calls).toHaveLength(count)
  fireEvent.click(screen.getByRole('button', { name: 'PDF का पृष्ठ 2 खोलें' }))
  expect(gate.requestReader).toHaveBeenLastCalledWith({ documentId: 7, page: 2 })
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'मैंने पाठ, अंक और शब्द सीमा की PDF से तुलना की है।' })
  )
  expect(screen.getByRole('button', { name: 'प्रश्न 1 सहेजें' })).toBeEnabled()
  mounted.rerender(
    <LocaleProvider locale="en">
      <PaperImport slot={slot} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('Text of question 1')).toHaveValue('Exact corrected draft.')
  expect(screen.getByRole('button', { name: 'Save question 1' })).toBeEnabled()
  expect(api.mock.calls).toHaveLength(count)
})
