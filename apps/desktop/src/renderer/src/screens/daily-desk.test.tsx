import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { AppRoutes } from '../routes'

type Res = { status: number; body: unknown }
type Route = () => Res | Promise<Res>
const ok = (body: unknown): Res => ({ status: 200, body })
const DRAFT: components['schemas']['MainsAttemptOut'] = {
  id: 9,
  source: 'manual',
  bank_source: null,
  prompt: 'Explain a trade-off in a hypothetical local policy.',
  marks: 15,
  status: 'draft',
  started_ms: 10,
  deadline_ms: 420010,
  finished_ms: null,
  target_words: 250,
  revision: 2,
  answer: 'Four private study words.',
  word_count: 4,
  late: null,
  elapsed_seconds: null,
  score_pct: null,
  review: null,
  rubric: {
    revision: 0,
    schema_version: 1,
    label: 'Practice rubric',
    late_penalty_pct: 0,
    criteria: [{ id: 'structure', title: 'Structure', guide: 'Organise points.', weight: 100 }]
  }
}
const ENTRY = {
  source_id: 'fictional',
  source_name: 'Synthetic source',
  title: 'Fictional headline',
  url: 'https://example.invalid/source',
  published_at: '2025-12-31T18:31:00+00:00',
  provenance: 'owner_supplied_snapshot'
}
const digest = (items: object[]): Res => ok({ day: null, timezone: 'Asia/Kolkata', items })
const routes = (over: Record<string, Route> = {}): ReturnType<typeof vi.fn> => {
  const api = vi.fn(async ({ path }: { method: string; path: string }) => {
    if (over[path]) return over[path]()
    if (path === '/dashboard/today')
      return ok({
        next_block: { document_id: 7, title: 'Nearby reading', page: 9 },
        due_cards: 2,
        review_remaining_today: 40,
        review_eligible_today: 2,
        verified_minutes_today: 0,
        verified_minutes_week: 0,
        heatmap: [],
        awaiting_gate_session_id: null
      })
    if (path === '/mains/attempts/active') return ok(null)
    if (path === '/mains/attempts') return ok([])
    if (path === '/mains/rubric') return ok(DRAFT.rubric)
    if (path === '/mains/questions') return ok({ items: [], next_before_id: null })
    if (path === '/mains/feedback/status') return ok({ available: false, mode: 'unavailable' })
    if (path === '/current-affairs/digest') return digest([])
    if (path === '/current-affairs/sources') return ok({ sources: [], live_fetch_enabled: false })
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}
function mount(): void {
  render(
    <MemoryRouter initialEntries={['/today']}>
      <AppRoutes />
    </MemoryRouter>
  )
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Daily study desk route', () => {
  it('uses real local metadata and resumes the saved draft at Mains Studio', async () => {
    const api = routes({
      '/mains/attempts/active': () => ok(DRAFT),
      '/current-affairs/digest': () => digest([ENTRY])
    })
    mount()
    const desk = await screen.findByRole('region', { name: /your study desk/i })
    const resume = await within(desk).findByRole('button', { name: /resume draft/i })
    expect(within(desk).getByText(/4 of 250 words saved/i)).toBeInTheDocument()
    expect(within(desk).queryByText(DRAFT.answer)).not.toBeInTheDocument()
    expect(within(desk).getByText(/owner-imported headlines/i)).toBeInTheDocument()
    expect(within(desk).getByText(/1 jan 2026/i)).toBeInTheDocument()
    expect(within(desk).getByText(/not live or verified news/i)).toBeInTheDocument()
    const primaries = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('data-variant') === 'primary')
    expect(primaries).toHaveLength(1)
    expect(primaries[0]).toHaveTextContent('Start review')
    expect(screen.getByText(/0 min verified today/i)).toBeInTheDocument()
    await userEvent.click(resume)
    expect(await screen.findByRole('heading', { name: 'Mains Studio' })).toBeInTheDocument()
    expect(await screen.findByDisplayValue(DRAFT.answer)).toBeInTheDocument()
    // Leaving Today refreshes due dates in the owner's vault files; nothing else may be written.
    const writes = api.mock.calls.map(([req]) => req).filter((req) => req.method !== 'GET')
    expect(writes.filter((req) => req.path !== '/vault/due-dates')).toEqual([])
  })

  it('jumps to the saved Current Affairs digest and uses a distinct empty draft state', async () => {
    routes({ '/current-affairs/digest': () => digest([ENTRY]) })
    mount()
    const desk = await screen.findByRole('region', { name: /your study desk/i })
    expect(await within(desk).findByText(/no saved draft/i)).toBeInTheDocument()
    expect(within(desk).queryByRole('button', { name: /resume draft/i })).not.toBeInTheDocument()
    await userEvent.click(within(desk).getByRole('button', { name: /open current affairs/i }))
    expect(
      await screen.findByRole('heading', { name: 'Current Affairs', level: 1 })
    ).toBeInTheDocument()
    expect(await screen.findByText(ENTRY.title)).toBeInTheDocument()
  })

  it('keeps independent loading, retry and empty states without stealing the primary CTA', async () => {
    let respond!: (r: Res) => void
    const pending = new Promise<Res>((resolve) => {
      respond = resolve
    })
    let attempts = 0
    const api = routes({
      '/mains/attempts/active': () => (++attempts === 1 ? pending : ok(DRAFT))
    })
    mount()
    const desk = await screen.findByRole('region', { name: /your study desk/i })
    expect(await within(desk).findByText(/no headlines saved/i)).toBeInTheDocument()
    expect(within(desk).getByText(/checking for a saved draft/i)).toBeInTheDocument()
    expect(within(desk).queryByText(/no saved draft/i)).not.toBeInTheDocument()
    await act(async () => respond({ status: 500, body: null }))
    expect(within(desk).getByRole('alert')).toHaveTextContent(/could not check your saved draft/i)
    expect(within(desk).getByText(/no headlines saved/i)).toBeInTheDocument()
    await userEvent.click(within(desk).getByRole('button', { name: /retry draft lookup/i }))
    expect(await within(desk).findByRole('button', { name: /resume draft/i })).toBeInTheDocument()
    expect(api.mock.calls.filter(([req]) => req.path === '/current-affairs/digest')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /start review/i })).toHaveAttribute(
      'data-variant',
      'primary'
    )
  })

  it('retains one reading CTA when prior verified minutes exist but the current reading queue is empty', async () => {
    routes({
      '/dashboard/today': () =>
        ok({
          next_block: null,
          due_cards: 0,
          review_remaining_today: 40,
          review_eligible_today: 0,
          verified_minutes_today: 50,
          verified_minutes_week: 120,
          heatmap: [],
          awaiting_gate_session_id: null
        }),
      '/mains/attempts/active': () => ok(DRAFT)
    })
    mount()
    await screen.findByText(/50 min verified today/i)
    expect(screen.getByRole('button', { name: /start studying/i })).toHaveAttribute(
      'data-variant',
      'primary'
    )
    expect(await screen.findByRole('button', { name: /resume draft/i })).toHaveAttribute(
      'data-variant',
      'secondary'
    )
  })

  it('does not describe an unavailable headline lookup as an empty digest', async () => {
    let attempts = 0
    const api = routes({
      '/mains/attempts/active': () => ok(DRAFT),
      '/current-affairs/digest': () =>
        ++attempts === 1 ? { status: 500, body: null } : digest([ENTRY])
    })
    mount()
    const desk = await screen.findByRole('region', { name: /your study desk/i })
    expect(await within(desk).findByRole('alert')).toHaveTextContent(
      /could not load saved headlines/i
    )
    expect(within(desk).queryByText(/no headlines saved/i)).not.toBeInTheDocument()
    expect(within(desk).getByRole('button', { name: /resume draft/i })).toBeEnabled()
    await userEvent.click(within(desk).getByRole('button', { name: /retry saved headlines/i }))
    expect(await within(desk).findByText(/1 jan 2026/i)).toBeInTheDocument()
    expect(api.mock.calls.filter(([req]) => req.path === '/mains/attempts/active')).toHaveLength(1)
  })
})
