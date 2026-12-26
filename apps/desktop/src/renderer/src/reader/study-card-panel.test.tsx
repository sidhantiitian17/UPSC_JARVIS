import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { StudyCardPanel } from './study-card-panel'
import { LocaleProvider } from '../i18n/locale-context'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

const chunk = {
  id: 17,
  page: 1,
  ordinal: 0,
  text: 'The plot used 12 units today.',
  char_start: 0,
  char_end: 29
}
const preview = {
  document_id: 1,
  chunk_id: 17,
  page: 1,
  ordinal: 0,
  cards: [],
  source_digest: 'a'.repeat(64),
  schedulable: [
    {
      preview_id: 'b'.repeat(64),
      stem: 'Fill in the blank: The plot used _____ units today.',
      options: ['12', '23', '34', '45'],
      answer_index: 0,
      source_quote: chunk.text
    }
  ]
}

afterEach(() => vi.resetAllMocks())

it('review preview is separate and only explicit save submits the exact selection', async () => {
  vi.mocked(api).mockImplementation(
    async (method) => (method === 'GET' ? preview : { card_id: 3, question_id: 4 }) as never
  )
  const user = userEvent.setup()
  const view = render(<StudyCardPanel documentId={1} chunk={chunk} onClose={() => undefined} />)
  await user.click(await screen.findByRole('button', { name: 'Review schedulable clozes' }))
  const save = screen.getByRole('button', { name: 'Save to review queue' })
  expect(save).toBeDisabled()
  expect(vi.mocked(api).mock.calls.filter((c) => c[0] === 'POST')).toHaveLength(0)
  await user.click(screen.getByRole('checkbox'))
  await user.click(save)
  await waitFor(() =>
    expect(screen.getByText(/Saved to the existing review queue/)).toBeInTheDocument()
  )
  expect(api).toHaveBeenCalledWith('POST', '/library/documents/1/chunks/17/study-cards/save', {
    source_digest: preview.source_digest,
    preview_id: preview.schedulable[0].preview_id,
    confirmed: true
  })
  expect(save).toBeDisabled()
  view.unmount()
  expect(vi.mocked(api).mock.calls.filter((c) => c[0] === 'POST')).toHaveLength(1)
})

it('keeps free self-check and explicit passage-only queue save separate across locale switches', async () => {
  vi.mocked(api).mockImplementation(
    async (method) =>
      (method === 'GET'
        ? {
            ...preview,
            cards: [{ before: 'The plot used ', answer: '12', after: ' units today.' }]
          }
        : { card_id: 3, question_id: 4 }) as never
  )
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <StudyCardPanel documentId={1} chunk={chunk} onClose={() => undefined} />
    </LocaleProvider>
  )
  const user = userEvent.setup()
  const rr = render(view('en'))
  await screen.findByRole('button', { name: 'Reveal answer' })
  const reads = vi.mocked(api).mock.calls.length
  rr.rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'अंश से याद करने का अभ्यास' })).toBeVisible()
  expect(screen.getByLabelText('छूटा हुआ शब्द')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'जवाब दिखाएँ' }))
  expect(screen.getByText('12')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'रिव्यू के लिए क्लोज़ कार्ड देखें' }))
  expect(screen.getByText(preview.schedulable[0].stem)).toBeVisible()
  expect(screen.getByText(chunk.text)).toBeVisible()
  expect(screen.getByRole('button', { name: 'रिव्यू कतार में सहेजें' })).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  rr.rerender(view('en'))
  expect(screen.getByRole('checkbox')).toBeChecked()
  expect(screen.getByText(preview.schedulable[0].stem)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'Save to review queue' }))
  expect(await screen.findByText(/Saved to the existing review queue/)).toBeVisible()
  expect(vi.mocked(api).mock.calls.filter(([method]) => method === 'POST')).toEqual([
    [
      'POST',
      '/library/documents/1/chunks/17/study-cards/save',
      {
        source_digest: preview.source_digest,
        preview_id: preview.schedulable[0].preview_id,
        confirmed: true
      }
    ]
  ])
  rr.rerender(view('hi'))
  expect(
    screen.getByText(/रिव्यू कतार में सहेजा गया। कोई रेटिंग या अध्ययन क्रेडिट नहीं जोड़ा गया/)
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'रिव्यू कतार में सहेजें' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(reads + 1)
})
