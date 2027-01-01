import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { FullPaperPanel } from './full-paper-panel'
import { clearPaperEditor } from './full-paper-draft-cache'
import type { components } from '@jarvis/shared'

const PATH = '/mains/papers'
const id = 'a'.repeat(32)
const bank: components['schemas']['MainsQuestionOut'][] = Array.from({ length: 20 }, (_, i) => ({
  id: i + 1,
  prompt: `Synthetic prompt ${i + 1}`,
  topic: 'Fixture',
  marks: i < 10 ? 10 : 15,
  provenance: 'manual-authored',
  attribution: 'Synthetic',
  revision: 0
}))
const slots = bank.map((q, i) => ({
  slot_index: i,
  question_id: q.id,
  question_revision: q.revision,
  topic: q.topic,
  prompt: q.prompt,
  marks: q.marks,
  provenance: q.provenance,
  attribution: q.attribution,
  snapshot_hash: 'b'.repeat(64),
  answer: '',
  skipped: false
}))
const paper = {
  id,
  revision: 0,
  status: 'timed',
  started_ms: 1800000000000,
  deadline_ms: 1800010800000,
  finished_ms: null,
  finish_kind: null,
  remaining_ms: 10800000,
  blocked_reason: null,
  slots,
  total_marks: 250,
  duration_minutes: 180,
  score: null
}
type Request = { method: string; path: string; body?: unknown }
type Response = { status: number; body: unknown }
function setup(
  current: unknown = null
): ReturnType<typeof vi.fn<(req: Request) => Promise<Response>>> {
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.path === `${PATH}/current`) return { status: 200, body: current }
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: [] }
    if (req.path.startsWith('/mains/questions?'))
      return { status: 200, body: { items: bank, next_before_id: null } }
    if (req.path === PATH && req.method === 'POST') return { status: 201, body: paper }
    throw Error('unexpected call')
  })
  vi.stubGlobal('jarvis', { api })
  render(<FullPaperPanel />)
  return api
}
afterEach(() => {
  clearPaperEditor()
  vi.unstubAllGlobals()
})

it('requires exact 10+10 bank refs and owner start, saves/revisits only explicitly, finishes retained paper without scoring', async () => {
  const api = setup()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Load saved bank questions' }))
  await screen.findByRole('checkbox', { name: /Synthetic prompt 1 · 10 marks/ })
  for (const question of bank)
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: `${question.prompt} · ${question.marks} marks · ${question.topic}`
      })
    )
  expect(screen.getByRole('button', { name: 'Start full paper' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /Start the continuous 180-minute/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Start full paper' }))
  expect(await screen.findByRole('timer', { name: 'Full paper time remaining' })).toBeVisible()
  const navigation = screen.getByRole('group', { name: 'Paper question navigator' })
  expect(navigation).toHaveClass('paper-question-navigator')
  expect(screen.getByRole('button', { name: /Question 1,/ })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByRole('button', { name: /Question 2,/ })).not.toHaveAttribute('aria-current')
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: PATH,
    body: {
      questions: bank.map((q) => ({ question_id: q.id, question_revision: q.revision })),
      confirm: true
    }
  })
  fireEvent.change(screen.getByLabelText('Paper answer draft'), {
    target: { value: 'Draft before revisit' }
  })
  expect(screen.getByRole('button', { name: /Question 2,/ })).toBeDisabled()
  const saved = {
    ...paper,
    revision: 1,
    slots: slots.map((slot, i) =>
      i === 0 ? { ...slot, answer: 'Draft before revisit', skipped: true } : slot
    )
  }
  api.mockResolvedValueOnce({ status: 200, body: saved })
  fireEvent.click(screen.getByRole('button', { name: 'Save and mark for revisit' }))
  await waitFor(() => expect(screen.getByRole('button', { name: /Question 2,/ })).toBeEnabled())
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: `${PATH}/${id}/slots/0`,
    body: { revision: 0, answer: 'Draft before revisit', skipped: true }
  })
  fireEvent.click(screen.getByRole('button', { name: /Question 2,/ }))
  expect(screen.getByRole('button', { name: /Question 2,/ })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByRole('button', { name: /Question 1,/ })).not.toHaveAttribute('aria-current')
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('')
  fireEvent.click(screen.getByRole('button', { name: /Question 1,/ }))
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Draft before revisit')
  expect(screen.getByRole('button', { name: 'Finish full paper' })).toBeDisabled()
  const finished = {
    ...saved,
    revision: 2,
    status: 'finished',
    remaining_ms: null,
    finish_kind: 'timed',
    finished_ms: 1800000100000
  }
  api.mockResolvedValueOnce({ status: 200, body: finished })
  fireEvent.click(screen.getByRole('checkbox', { name: /Finish this paper using only/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Finish full paper' }))
  expect(await screen.findByText(/Finished paper · preserved timed artifact/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: `${PATH}/${id}/finish`,
    body: { revision: 1, confirm: true }
  })
  expect(api.mock.calls.some(([req]) => req.path.startsWith('/mains/attempts'))).toBe(false)
  expect(screen.queryByRole('timer', { name: 'Full paper time remaining' })).not.toBeInTheDocument()
})
it('recovered paper shows retained draft read-only with no fabricated countdown; finish explicitly', async () => {
  const recovered = {
    ...paper,
    status: 'recovered',
    remaining_ms: null,
    slots: slots.map((slot, i) => (i === 0 ? { ...slot, answer: 'Before restart' } : slot))
  }
  const api = setup(recovered)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  expect(await screen.findByText(/Recovered paper · no timed countdown/)).toBeVisible()
  expect(screen.queryByRole('timer', { name: 'Full paper time remaining' })).not.toBeInTheDocument()
  expect(screen.getByLabelText('Paper answer draft')).toHaveAttribute('readonly')
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Before restart')
  expect(screen.queryByRole('button', { name: 'Save answer draft' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Finish full paper' })).toBeDisabled()
  api.mockResolvedValueOnce({
    status: 200,
    body: {
      ...recovered,
      status: 'finished',
      revision: 1,
      finished_ms: 1800000100000,
      finish_kind: 'recovered'
    }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /Finish this paper using only/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Finish full paper' }))
  expect(await screen.findByText(/Finished paper · preserved recovered artifact/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(3)
})
it('stale save retains unsaved editor text and blocks navigation/finish until explicitly discarded', async () => {
  const api = setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  await screen.findByRole('timer', { name: 'Full paper time remaining' })
  fireEvent.change(screen.getByLabelText('Paper answer draft'), {
    target: { value: 'Unsaved owner text' }
  })
  api.mockResolvedValueOnce({ status: 409, body: { detail: 'Paper expired' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save answer draft' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Paper expired')
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Unsaved owner text')
  expect(screen.getByRole('button', { name: 'Finish full paper' })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Question 2,/ })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Discard unsaved editor changes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm discard unsaved editor text' }))
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('')
  expect(api).toHaveBeenCalledTimes(3)
})

it('route departure and remount restore only the exact unsaved editor, explicit discard clears it', async () => {
  setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  await screen.findByLabelText('Paper answer draft')
  fireEvent.click(screen.getByRole('button', { name: /Question 3,/ }))
  fireEvent.change(screen.getByLabelText('Paper answer draft'), {
    target: { value: 'Unsaved across route' }
  })
  cleanup()
  const api = setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  expect(await screen.findByLabelText('Paper answer draft')).toHaveValue('Unsaved across route')
  expect(screen.getByText(/Question 3 · 10 marks/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Discard unsaved editor changes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm discard unsaved editor text' }))
  cleanup()
  setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  expect(await screen.findByLabelText('Paper answer draft')).toHaveValue('')
})

it('stale revision after status refresh detaches unsaved text and cannot overwrite the newer saved answer', async () => {
  const api = setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  fireEvent.change(await screen.findByLabelText('Paper answer draft'), {
    target: { value: 'Old unsaved copy' }
  })
  api.mockResolvedValueOnce({
    status: 200,
    body: {
      ...paper,
      revision: 1,
      slots: slots.map((slot, i) => (i === 0 ? { ...slot, answer: 'New saved answer' } : slot))
    }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Refresh saved paper and clock' }))
  expect(await screen.findByLabelText('Older unsaved paper text')).toHaveValue('Old unsaved copy')
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('New saved answer')
  expect(screen.getByLabelText('Paper answer draft')).toHaveAttribute('readonly')
  expect(screen.getByRole('button', { name: 'Finish full paper' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Save answer draft' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Discard older unsaved text' }))
  expect(screen.queryByLabelText('Older unsaved paper text')).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(3)
})

it('a conservative countdown reaching zero permits status-only refresh without losing same-generation unsaved text', async () => {
  const api = setup({ ...paper, remaining_ms: 800 })
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  fireEvent.change(await screen.findByLabelText('Paper answer draft'), {
    target: { value: 'Keep my unsaved wording' }
  })
  expect(await screen.findByText(/Displayed time ended/, {}, { timeout: 2500 })).toBeVisible()
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Keep my unsaved wording')
  expect(screen.queryByRole('button', { name: 'Save answer draft' })).not.toBeInTheDocument()
  api.mockResolvedValueOnce({ status: 200, body: { ...paper, remaining_ms: 60000 } })
  fireEvent.click(screen.getByRole('button', { name: 'Refresh saved paper and clock' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save answer draft' })).toBeEnabled()
  )
  expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Keep my unsaved wording')
  expect(api).toHaveBeenCalledTimes(3)
})

it('keeps the exact active clock and unsaved answer across EN-HI-EN and saves only on the Hindi action', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.path === `${PATH}/current`) return { status: 200, body: paper }
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: [] }
    if (req.method === 'PUT')
      return {
        status: 200,
        body: {
          ...paper,
          revision: 1,
          remaining_ms: 10798000,
          slots: slots.map((slot, i) =>
            i === 0 ? { ...slot, answer: 'Exact private draft', skipped: true } : slot
          )
        }
      }
    throw Error('unexpected call')
  })
  vi.stubGlobal('jarvis', { api })
  const mounted = render(
    <LocaleProvider locale="en">
      <FullPaperPanel />
    </LocaleProvider>
  )
  try {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
    })
    expect(screen.getByRole('timer', { name: 'Full paper time remaining' })).toHaveTextContent(
      '180:00'
    )
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer', { name: 'Full paper time remaining' })).toHaveTextContent(
      '179:59'
    )
    fireEvent.change(screen.getByLabelText('Paper answer draft'), {
      target: { value: 'Exact private draft' }
    })
    expect(screen.getByRole('button', { name: /Question 2,/ })).toBeDisabled()
    expect(api).toHaveBeenCalledTimes(2)
    mounted.rerender(
      <LocaleProvider locale="hi">
        <FullPaperPanel />
      </LocaleProvider>
    )
    expect(screen.getByRole('timer', { name: 'पूरे पेपर का शेष समय' })).toHaveTextContent('179:59')
    expect(screen.getByLabelText('पेपर उत्तर का ड्राफ्ट')).toHaveValue('Exact private draft')
    expect(screen.getByText('Synthetic prompt 1')).toBeVisible()
    expect(screen.getByText(/Synthetic$/)).toBeVisible()
    expect(screen.getByRole('button', { name: /प्रश्न 2,/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'पूरा पेपर समाप्त करें' })).toBeDisabled()
    expect(api).toHaveBeenCalledTimes(2)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer', { name: 'पूरे पेपर का शेष समय' })).toHaveTextContent('179:58')
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'सहेजें और दोबारा देखने के लिए चिह्नित करें' })
      )
    )
    expect(api).toHaveBeenLastCalledWith({
      method: 'PUT',
      path: `${PATH}/${id}/slots/0`,
      body: { revision: 0, answer: 'Exact private draft', skipped: true }
    })
    expect(api).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', { name: /प्रश्न 2,/ })).toBeEnabled()
    mounted.rerender(
      <LocaleProvider locale="en">
        <FullPaperPanel />
      </LocaleProvider>
    )
    expect(screen.getByRole('timer', { name: 'Full paper time remaining' })).toHaveTextContent(
      '179:58'
    )
    expect(screen.getByLabelText('Paper answer draft')).toHaveValue('Exact private draft')
    expect(
      screen.getByRole('button', { name: 'Question 1, 10 marks, revisit, draft saved' })
    ).toHaveAttribute('aria-current', 'true')
    expect(api).toHaveBeenCalledTimes(3)
  } finally {
    mounted.unmount()
    vi.useRealTimers()
  }
})

it('prints the open question on a Mains paper sheet with word limit and margin marks', async () => {
  setup(paper)
  fireEvent.click(screen.getByRole('button', { name: 'Open full-paper practice' }))
  const sheet = await screen.findByRole('region', { name: 'Question paper' })
  expect(sheet).toHaveTextContent('Civil Services (Main) Examination — practice paper')
  expect(sheet).toHaveTextContent('General Studies')
  expect(sheet).toHaveTextContent('not an official UPSC paper')
  expect(sheet).toHaveTextContent('Time Allowed: Three Hours')
  expect(sheet).toHaveTextContent('Maximum Marks: 250')
  expect(sheet).toHaveTextContent('There are TWENTY questions in this paper')
  expect(sheet).toHaveTextContent('Q.1')
  expect(sheet).toHaveTextContent('Synthetic prompt 1')
  expect(sheet).toHaveTextContent('(Answer in 150 words)')
  fireEvent.click(screen.getByRole('button', { name: /Question 11,/ }))
  expect(sheet).toHaveTextContent('Q.11')
  expect(sheet).toHaveTextContent('(Answer in 250 words)')
})
