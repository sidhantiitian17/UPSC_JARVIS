import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import AfterMockPanel from './pyq.top.10.after-mock'
import SureMistakesPanel from './pyq.top.20.sure-mistakes'

const open = vi.hoisted(() => vi.fn())
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader: open }) }))

const question = { id: 'PRE-2024-GS1-071', stem: 'Consider the following statements.', year: 2024 }
const mock = {
  id: 'm1',
  kind: 'mini',
  title: 'Polity',
  finished_at: '2026-12-26T10:00:00Z',
  topics: [
    {
      node_id: 'a',
      title: 'Fundamental Rights',
      questions: [question],
      place: { document_id: 7, page: 112, title: 'Indian Polity' }
    },
    {
      node_id: null,
      title: null,
      questions: [{ ...question, id: 'x', stem: 'Other' }],
      place: null
    }
  ]
}
function show(body: unknown, panel: React.JSX.Element): ReturnType<typeof vi.fn> {
  const api = vi.fn(async () => ({ status: 200, body }))
  vi.stubGlobal('jarvis', { api })
  render(<MemoryRouter>{panel}</MemoryRouter>)
  return api
}
afterEach(() => vi.unstubAllGlobals())

it('lists the topics of the mock, opens the page and shows no score', async () => {
  show(mock, <AfterMockPanel />)
  expect(await screen.findByRole('heading', { name: 'Fundamental Rights' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Questions without a topic yet' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Open Indian Polity, page 112' }))
  expect(open).toHaveBeenCalledWith({ documentId: 7, page: 112 })
  expect(
    screen.getByRole('link', { name: 'Try again: Consider the following statements.' })
  ).toHaveAttribute('href', '/pyq/question/PRE-2024-GS1-071')
  expect(document.body.textContent).not.toMatch(/%|marks|correct/i)
})

it('lists sure mistakes to try again', async () => {
  show([{ ...question, day: '2026-12-25' }], <SureMistakesPanel />)
  expect(
    await screen.findByRole('heading', { name: 'Sure, but the answer was another' })
  ).toBeInTheDocument()
  expect(screen.getAllByRole('link')).toHaveLength(1)
})

it('shows nothing when there is nothing to look at', async () => {
  const none = show(null, <AfterMockPanel />)
  await waitFor(() => expect(none).toHaveBeenCalled())
  expect(document.body.textContent).toBe('')
  const empty = show([], <SureMistakesPanel />)
  await waitFor(() => expect(empty).toHaveBeenCalled())
  expect(document.body.textContent).toBe('')
})
