import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReviewSession } from '../review/review-session'
import { GateProvider, useGate } from './gate-host'

const SESSION = { id: 3, document_id: 7, document_title: 'Polity', status: 'gate' }
const GATE = {
  session_id: 3,
  questions: [
    {
      id: 1,
      stem: 'Only question?',
      options: ['a', 'b', 'c', 'd'],
      style: 'recall',
      source: 'generated',
      interleaved: false,
      chunk_id: 1,
      page: 1,
      ordinal: 0
    }
  ],
  answered_question_ids: [],
  discarded: 0,
  fallback_used: false,
  short_range: false
}
const FAIL = {
  session_id: 3,
  total: 1,
  correct: 0,
  retention_pct: 0,
  evidence_status: 'source_text_checked',
  source_proof_status: 'content_bound',
  passed: false,
  skipped: false,
  xp: 0,
  pass_mark: 70,
  restudy: [{ chunk_id: 1, document_id: 7, book: 'Polity', page: 12, ordinal: 0, quote: 'q' }],
  nodes: []
}

function Probe(): React.JSX.Element {
  const { openGate, readerRequest, annotationsLocked } = useGate()
  const loc = useLocation()
  return (
    <main id="main-content" tabIndex={-1}>
      <output aria-label="annotation lock">{annotationsLocked ? 'locked' : 'unlocked'}</output>
      <output aria-label="path">{loc.pathname}</output>
      <output aria-label="request">
        {readerRequest ? `${readerRequest.documentId}:${readerRequest.page}` : ''}
      </output>
      <button onClick={() => openGate({ sessionId: 3, documentId: 7 })}>open gate</button>
    </main>
  )
}

function setup(awaiting: object | null, startupUnavailable = false): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.path === '/review/queue')
      return {
        status: 200,
        body: [
          {
            card_id: 1,
            question_id: 42,
            subject: 'fictional',
            due: '2026-11-01T00:00:00Z',
            revision: 'a'.repeat(64),
            stem: 'Background review?',
            options: ['One', 'Two', 'Three', 'Four'],
            answered_index: null
          }
        ]
      }
    if (req.path.endsWith('/rate'))
      return { status: 200, body: { card_id: 1, due: '2026-11-02T00:00:00Z', interval_days: 1 } }
    if (req.path === '/sessions/awaiting-gate') {
      if (startupUnavailable) {
        startupUnavailable = false
        return { status: 503, body: { error: 'sidecar-not-ready' } }
      }
      return { status: 200, body: awaiting }
    }
    if (req.path === '/sessions/3/gate' && req.method === 'POST') return { status: 200, body: GATE }
    if (req.path === '/sessions/3/gate/answer')
      return {
        status: 200,
        body: {
          question_id: 1,
          correct: false,
          chosen_index: 0,
          answer_index: 1,
          explanation: '',
          source_quote: 'q',
          chunk_id: 1,
          page: 12,
          ordinal: 0
        }
      }
    if (req.path === '/sessions/3/gate/finish') return { status: 200, body: FAIL }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}

const mount = (): void => {
  render(
    <MemoryRouter initialEntries={['/today']}>
      <GateProvider>
        <Probe />
      </GateProvider>
    </MemoryRouter>
  )
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('GateProvider', () => {
  it('reopens a gate that was waiting when the app started', async () => {
    setup(SESSION)
    mount()
    expect(await screen.findByRole('dialog', { name: /recall gate/i })).toBeInTheDocument()
    expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^locked$/)
  })

  it.each([null, SESSION])(
    'keeps startup locked until the real awaiting-gate retry succeeds (%j)',
    async (awaiting) => {
      const api = setup(awaiting, true)
      mount()
      expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^locked$/)
      await waitFor(() =>
        expect(
          api.mock.calls.filter(([req]) => req.path === '/sessions/awaiting-gate')
        ).toHaveLength(2)
      )
      if (awaiting) {
        expect(await screen.findByRole('dialog', { name: /recall gate/i })).toBeInTheDocument()
        expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^locked$/)
      } else {
        await waitFor(() =>
          expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^unlocked$/)
        )
      }
    }
  )

  it('shows nothing when no gate is waiting', async () => {
    setup(null)
    mount()
    await waitFor(() => expect(screen.getByLabelText('path')).toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^unlocked$/)
    )
  })

  it('opens a gate on request and hides it when closed', async () => {
    setup(null)
    mount()
    await userEvent.click(screen.getByText('open gate'))
    await screen.findByText('Only question?')
    await userEvent.keyboard('1g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('button', { name: /^done$/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('annotation lock')).toHaveTextContent(/^unlocked$/)
  })

  it('sends the owner to the reader page that needs restudy', async () => {
    setup(null)
    mount()
    await userEvent.click(screen.getByText('open gate'))
    await screen.findByText('Only question?')
    await userEvent.keyboard('1g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('button', { name: /review page 12/i }))
    await waitFor(() => expect(screen.getByLabelText('path')).toHaveTextContent('/study'))
    expect(screen.getByLabelText('request')).toHaveTextContent('7:12')
    expect(screen.getByRole('main')).toHaveFocus()
  })
})

it('makes the entire background inert, traps Tab and restores the opener', async () => {
  setup(null)
  mount()
  const opener = screen.getByRole('button', { name: 'open gate' })
  await userEvent.click(opener)
  const dialog = await screen.findByRole('dialog', { name: /recall gate/i })
  await screen.findByText('Only question?')
  expect(opener.closest('[inert]')).not.toBeNull()
  expect(dialog).toHaveFocus()
  await userEvent.tab({ shift: true })
  const last = screen.getByRole('button', { name: 'Emergency skip' })
  expect(last).toHaveFocus()
  await userEvent.tab()
  expect(screen.getAllByRole('radio')[0]).toHaveFocus()
  await userEvent.tab({ shift: true })
  expect(last).toHaveFocus()
  dialog.focus()
  await userEvent.keyboard('1g')
  await screen.findByTestId('verdict')
  await userEvent.keyboard('{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: /^done$/i }))
  expect(opener.closest('[inert]')).toBeNull()
  expect(opener).toHaveFocus()
})

it('actual gate-local keys cannot drive a simultaneously mounted background Review', async () => {
  const api = setup(null)
  render(
    <MemoryRouter>
      <GateProvider>
        <Probe />
        <ReviewSession onClose={() => {}} />
      </GateProvider>
    </MemoryRouter>
  )
  await screen.findByText('Background review?')
  await userEvent.click(screen.getByRole('button', { name: 'open gate' }))
  await screen.findByText('Only question?')
  await userEvent.keyboard('1g')
  await screen.findByTestId('verdict')
  // A second number in the gate feedback phase used to rate the hidden Review.
  await userEvent.keyboard('3')
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/rate'))).toHaveLength(0)
  expect(screen.getAllByTestId('verdict')).toHaveLength(1)
  await userEvent.keyboard('{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: 'Done' }))
  expect(screen.getByText('Background review?')).toBeVisible()
})
