import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { StartDelayCard } from './start-delay-card'

it('shows unavailable until explicit schedule and then requires explicit session selection', async () => {
  const base = {
    status: 'unavailable',
    local_date: '2026-12-24',
    plan_revision: 'plan',
    revision: null,
    candidates: []
  }
  const scheduled = {
    ...base,
    status: 'scheduled',
    revision: 'rev',
    planned_start: '2026-12-24T10:30:00+05:30',
    candidates: [{ id: 6, started_at: '2026-12-24T10:40:00+05:30' }]
  }
  const api = vi.fn(async ({ path, method }: { path: string; method: string }) => ({
    status: 200,
    body:
      path === '/library/documents'
        ? [{ id: 1, title: 'Example', page_count: 1 }]
        : path === '/library/documents/1/pages/1/chunks'
          ? [{ id: 3, page: 1, ordinal: 0, text: 'Example paragraph' }]
          : method === 'PUT'
            ? scheduled
            : path.endsWith('/link')
              ? {
                  ...scheduled,
                  status: 'linked',
                  actual_start: scheduled.candidates[0].started_at,
                  delay_seconds: 600
                }
              : base
  }))
  vi.stubGlobal('jarvis', { api })
  try {
    const view = render(
      <LocaleProvider locale="en">
        <StartDelayCard />
      </LocaleProvider>
    )
    expect(api).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open start tracking' }))
    })
    expect(screen.getByText('No valid scheduled start has been confirmed.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Study document'), { target: { value: '1' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Find page bookmarks' }))
    })
    fireEvent.change(screen.getByLabelText('Start bookmark'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Local start time'), { target: { value: '10:30' } })
    fireEvent.change(screen.getByLabelText('UTC offset'), { target: { value: '+05:30' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm planned start' }))
    })
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/planner/start-delay',
      body: {
        plan_revision: 'plan',
        expected_revision: null,
        planned_start: '2026-12-24T10:30:00+05:30',
        document_id: 1,
        chunk_id: 3
      }
    })
    const link = screen.getByRole('button', { name: 'Confirm session link' })
    expect(link).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Recorded session'), { target: { value: '6' } })
    await act(async () => {
      fireEvent.click(link)
    })
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/planner/start-delay/link',
      body: { expected_revision: 'rev', session_id: 6 }
    })
    expect(screen.getByText(/10 min delay/)).toBeInTheDocument()
    const count = api.mock.calls.length
    view.rerender(
      <LocaleProvider locale="hi">
        <StartDelayCard />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'नियोजित शुरुआत की ट्रैकिंग' })).toBeInTheDocument()
    expect(screen.getByText(/10 मिनट की देरी/)).toBeInTheDocument()
    expect(screen.getByText(/2026-12-24T10:40:00\+05:30/)).toBeInTheDocument()
    view.rerender(
      <LocaleProvider locale="en">
        <StartDelayCard />
      </LocaleProvider>
    )
    expect(screen.getByText(/10 min delay/)).toBeInTheDocument()
    expect(api).toHaveBeenCalledTimes(count)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('shows a missing linked delay as unknown rather than zero in either locale', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      status: 'linked',
      local_date: '2026-12-24',
      plan_revision: 'plan',
      revision: 'rev',
      actual_start: null,
      delay_seconds: null,
      candidates: []
    }
  }))
  vi.stubGlobal('jarvis', { api })
  try {
    const view = render(
      <LocaleProvider locale="en">
        <StartDelayCard />
      </LocaleProvider>
    )
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Open start tracking' }))
    )
    expect(screen.getByText('Actual: Unknown · Delay unknown')).toBeInTheDocument()
    expect(screen.queryByText(/0 min delay/)).not.toBeInTheDocument()
    view.rerender(
      <LocaleProvider locale="hi">
        <StartDelayCard />
      </LocaleProvider>
    )
    expect(screen.getByText('वास्तविक: अज्ञात · देरी अज्ञात')).toBeInTheDocument()
    expect(screen.queryByText(/0 मिनट की देरी/)).not.toBeInTheDocument()
    view.rerender(
      <LocaleProvider locale="en">
        <StartDelayCard />
      </LocaleProvider>
    )
    expect(screen.getByText('Actual: Unknown · Delay unknown')).toBeInTheDocument()
    expect(api).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})
