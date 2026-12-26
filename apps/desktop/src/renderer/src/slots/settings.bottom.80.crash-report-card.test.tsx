import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CrashReportCard from './settings.bottom.80.crash-report-card'

describe('CrashReportCard', () => {
  afterEach(() => {
    delete (window as { jarvis?: unknown }).jarvis
  })

  it('lists local error count, saves a support report on user click, and clears log', async () => {
    const list = vi.fn().mockResolvedValue([
      {
        at: '2026-12-25T15:00:00.000Z',
        scope: 'screen',
        name: 'mains',
        errorName: 'TypeError',
        message: 'Unexpected state',
        stackTop: []
      }
    ])
    const saveReport = vi
      .fn()
      .mockResolvedValue({ saved: true, path: 'C:/Users/me/report.json', count: 1 })
    const clear = vi.fn().mockResolvedValue(undefined)

    ;(window as { jarvis?: unknown }).jarvis = {
      ext: { 'crash-recovery': { list, saveReport, clear } }
    }

    render(<CrashReportCard />)
    await waitFor(() => expect(screen.getByText(/1 local error/i)).toBeInTheDocument())
    expect(screen.getByText(/never sent automatically/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Save support report/i }))
    await waitFor(() => expect(saveReport).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Support report saved/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Clear log/i }))
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/0 local errors/i)).toBeInTheDocument()
  })
})
