import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { BackgroundProgressStrip } from '../components/background-progress-strip'
import { BackgroundProgressProvider, requestBackgroundRefresh } from './progress-context'

type MockRequest = { method: string; path: string; body?: unknown }

function mockSidecar(handler: (req: MockRequest) => { status: number; body: unknown }): void {
  vi.stubGlobal('jarvis', {
    api: vi.fn(async (req: MockRequest) => handler(req))
  })
}

describe('BackgroundProgressProvider central poller', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('picks up a mod build started after launch and transitions when done', async () => {
    let jobState: 'none' | 'running' | 'ready' = 'none'
    mockSidecar((req) => {
      if (req.path === '/upgrades') {
        if (jobState === 'none') return { status: 200, body: { jobs: [] } }
        return {
          status: 200,
          body: {
            jobs: [
              {
                id: 'job-1',
                requirement: 'Add focus streak badge',
                state: jobState,
                steps: jobState === 'running' ? 12 : 16,
                max_steps: 80,
                message: jobState === 'running' ? 'Writing card' : 'Ready in Mods',
                created_at: new Date().toISOString()
              }
            ]
          }
        }
      }
      if (req.path === '/library/documents') return { status: 200, body: [] }
      if (req.path.startsWith('/telegram/material')) return { status: 200, body: [] }
      return { status: 404, body: {} }
    })

    render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip />
      </BackgroundProgressProvider>
    )

    expect(screen.queryByText('Add focus streak badge')).not.toBeInTheDocument()

    // User starts a build AFTER the app launched.
    jobState = 'running'
    act(() => {
      requestBackgroundRefresh()
    })
    expect(await screen.findByText('Add focus streak badge')).toBeInTheDocument()
    expect(screen.getByText('Step 12 · Writing card')).toBeInTheDocument()

    // Build finishes.
    jobState = 'ready'
    act(() => {
      requestBackgroundRefresh()
    })
    await waitFor(() => expect(screen.getByText('Completed')).toBeInTheDocument())
  })

  it('keeps the sidecar poll and exact cancel payload independent of locale', async () => {
    const requests: MockRequest[] = []
    mockSidecar((req) => {
      requests.push(req)
      if (req.path === '/upgrades')
        return {
          status: 200,
          body: {
            jobs: [
              {
                id: 'job-1',
                requirement: 'Raw requirement',
                state: 'running',
                steps: 16,
                max_steps: 80,
                message: 'Raw status',
                created_at: new Date().toISOString()
              }
            ]
          }
        }
      if (req.path === '/upgrades/job-1/cancel') return { status: 200, body: {} }
      if (req.path === '/library/documents' || req.path.startsWith('/telegram/material'))
        return { status: 200, body: [] }
      return { status: 404, body: {} }
    })
    const show = (locale: 'en' | 'hi'): React.JSX.Element => (
      <LocaleProvider locale={locale}>
        <BackgroundProgressProvider>
          <BackgroundProgressStrip />
        </BackgroundProgressProvider>
      </LocaleProvider>
    )
    const view = render(show('en'))
    await screen.findByText('Step 16 · Raw status')
    await act(async () => {})
    const before = requests.slice()
    view.rerender(show('hi'))
    expect(screen.getByText('चरण 16 · Raw status')).toBeInTheDocument()
    await act(async () => {})
    expect(requests).toEqual(before)
    view.rerender(show('en'))
    expect(screen.getByText('Step 16 · Raw status')).toBeInTheDocument()
    await act(async () => {})
    expect(requests).toEqual(before)
    view.rerender(show('hi'))
    fireEvent.click(screen.getByRole('button', { name: 'Raw requirement रद्द करें' }))
    expect(await screen.findByText('रद्द हुआ')).toBeInTheDocument()
    expect(requests).toEqual([
      ...before,
      { method: 'POST', path: '/upgrades/job-1/cancel', body: { confirmed: true } }
    ])
    expect(screen.getByRole('status')).toHaveTextContent('Raw requirement: रद्द हुआ')
  })

  it('completes queued Telegram downloads when saved and keeps dismissed failed items hidden', async () => {
    let tgState: 'queued' | 'saved' | 'failed' = 'queued'
    mockSidecar((req) => {
      if (req.path === '/upgrades') return { status: 200, body: { jobs: [] } }
      if (req.path === '/library/documents') return { status: 200, body: [] }
      if (req.path.includes('status=queued')) {
        return {
          status: 200,
          body:
            tgState === 'queued'
              ? [
                  {
                    id: 7,
                    title: 'Polity Notes.pdf',
                    status: 'queued',
                    posted_at: new Date().toISOString()
                  }
                ]
              : []
        }
      }
      if (req.path.includes('status=saved')) {
        return {
          status: 200,
          body:
            tgState === 'saved'
              ? [
                  {
                    id: 7,
                    title: 'Polity Notes.pdf',
                    status: 'saved',
                    posted_at: new Date().toISOString()
                  }
                ]
              : []
        }
      }
      if (req.path.includes('status=failed')) {
        return {
          status: 200,
          body:
            tgState === 'failed'
              ? [
                  {
                    id: 9,
                    title: 'Bad.pdf',
                    status: 'failed',
                    message: 'Download timed out',
                    posted_at: new Date().toISOString()
                  }
                ]
              : []
        }
      }
      return { status: 200, body: [] }
    })

    render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip />
      </BackgroundProgressProvider>
    )

    expect(await screen.findByText('Telegram: Polity Notes.pdf')).toBeInTheDocument()

    tgState = 'saved'
    act(() => {
      requestBackgroundRefresh()
    })
    await waitFor(() => expect(screen.getByText('Completed')).toBeInTheDocument())

    // Now test failed item dismissal persistence across subsequent polls.
    tgState = 'failed'
    act(() => {
      requestBackgroundRefresh()
    })
    expect(await screen.findByText('Telegram: Bad.pdf')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Dismiss Telegram: Bad\.pdf/i }))
    expect(screen.queryByText('Telegram: Bad.pdf')).not.toBeInTheDocument()

    // Polling again must NOT resurrect the dismissed failed item.
    act(() => {
      requestBackgroundRefresh()
    })
    await waitFor(() => expect(screen.queryByText('Telegram: Bad.pdf')).not.toBeInTheDocument())
  })

  it('skips idle scanned books during fast polls and re-scans only on explicit refresh', async () => {
    const ocrCalls: string[] = []
    let doc2Status: 'none' | 'running' = 'none'
    mockSidecar((req) => {
      if (req.path === '/upgrades') return { status: 200, body: { jobs: [] } }
      if (req.path.startsWith('/telegram/material')) return { status: 200, body: [] }
      if (req.path === '/library/documents') {
        return {
          status: 200,
          body: [
            { id: 1, title: 'Done Book', scanned: true },
            { id: 2, title: 'New Book', scanned: true }
          ]
        }
      }
      if (req.path === '/library/documents/1/ocr') {
        ocrCalls.push('1')
        return {
          status: 200,
          body: { document_id: 1, status: 'done', pages_done: 10, page_count: 10, pages_failed: 0 }
        }
      }
      if (req.path === '/library/documents/2/ocr') {
        ocrCalls.push('2')
        return {
          status: 200,
          body: {
            document_id: 2,
            status: doc2Status,
            pages_done: doc2Status === 'running' ? 3 : 0,
            page_count: 12,
            pages_failed: 0
          }
        }
      }
      return { status: 200, body: [] }
    })

    render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip />
      </BackgroundProgressProvider>
    )

    // Initial mount scans both scanned books once.
    await waitFor(() => expect(ocrCalls).toEqual(['1', '2']))

    // User starts OCR on book 2 and triggers explicit refresh.
    doc2Status = 'running'
    act(() => {
      requestBackgroundRefresh()
    })
    expect(await screen.findByText('OCR: New Book')).toBeInTheDocument()
    expect(screen.getByText('3 of 12 pages (25%)')).toBeInTheDocument()
  })

  it('does not call a paused book OCR canceled, and shows it again on resume', async () => {
    let status: 'running' | 'paused' = 'running'
    mockSidecar((req) => {
      if (req.path === '/upgrades') return { status: 200, body: { jobs: [] } }
      if (req.path.startsWith('/telegram/material')) return { status: 200, body: [] }
      if (req.path === '/library/documents') {
        return { status: 200, body: [{ id: 2, title: 'New Book', scanned: true }] }
      }
      if (req.path === '/library/documents/2/ocr') {
        return {
          status: 200,
          body: { document_id: 2, status, pages_done: 3, page_count: 12, pages_failed: 0 }
        }
      }
      return { status: 200, body: [] }
    })

    render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip />
      </BackgroundProgressProvider>
    )
    expect(await screen.findByText('OCR: New Book')).toBeInTheDocument()

    // Pausing is not canceling: no canceled badge or announcement.
    status = 'paused'
    act(() => {
      requestBackgroundRefresh()
    })
    await waitFor(() => expect(screen.queryByText('OCR: New Book')).not.toBeInTheDocument())
    expect(screen.queryByText('Canceled')).not.toBeInTheDocument()

    status = 'running'
    act(() => {
      requestBackgroundRefresh()
    })
    expect(await screen.findByText('OCR: New Book')).toBeInTheDocument()
    expect(screen.getByText('3 of 12 pages (25%)')).toBeInTheDocument()
  })
})

describe('BackgroundProgressProvider never invents a time', () => {
  let now = 0

  function withClock(): void {
    now = Date.parse('2026-12-26T09:00:00Z')
    vi.spyOn(Date, 'now').mockImplementation(() => now)
  }

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function mockWithHistory(handler: (req: MockRequest) => unknown): ReturnType<typeof vi.fn> {
    const saveDuration = vi.fn(async () => ({}))
    vi.stubGlobal('jarvis', {
      api: vi.fn(async (req: MockRequest) => ({ status: 200, body: handler(req) })),
      ext: {
        'background-progress': {
          loadHistory: async () => ({}),
          saveDuration,
          watchClose: async () => undefined
        }
      }
    })
    return saveDuration
  }

  const view = (): void => {
    render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip />
      </BackgroundProgressProvider>
    )
  }

  const refresh = (): void => {
    act(() => {
      requestBackgroundRefresh()
    })
  }

  it('times a Telegram download from when the app saw it, not from when it was posted', async () => {
    withClock()
    let state: 'queued' | 'saved' = 'queued'
    const item = { id: 3, title: 'Old Notes.pdf', posted_at: '2026-11-26T09:00:00Z' }
    const saveDuration = mockWithHistory((req) => {
      if (req.path === '/upgrades') return { jobs: [] }
      if (req.path.includes(`status=${state}`)) return [{ ...item, status: state }]
      return []
    })
    view()
    expect(await screen.findByText('Telegram: Old Notes.pdf')).toBeInTheDocument()

    now += 20_000
    state = 'saved'
    refresh()

    await waitFor(() => expect(saveDuration).toHaveBeenCalled())
    expect(saveDuration).toHaveBeenCalledWith('telegram-download', 20_000)
  })

  it('estimates a resumed book from the pages read now, not the pages read earlier', async () => {
    withClock()
    let done = 200
    let status: 'running' | 'done' = 'running'
    const saveDuration = mockWithHistory((req) => {
      if (req.path === '/upgrades') return { jobs: [] }
      if (req.path === '/library/documents') return [{ id: 1, title: 'Big Book', scanned: true }]
      if (req.path === '/library/documents/1/ocr') {
        return { document_id: 1, status, pages_done: done, page_count: 400, pages_failed: 0 }
      }
      return []
    })
    view()
    expect(await screen.findByText('OCR: Big Book')).toBeInTheDocument()
    expect(screen.getByText('Time left not known yet')).toBeInTheDocument()

    // Two more pages in ten seconds: 198 pages left is about 17 minutes.
    now += 10_000
    done = 202
    refresh()
    expect(await screen.findByText('About 17 min left')).toBeInTheDocument()

    // A part of a book says nothing about how long a whole one takes.
    done = 400
    status = 'done'
    refresh()
    await waitFor(() => expect(screen.getByText('Completed')).toBeInTheDocument())
    expect(saveDuration).not.toHaveBeenCalled()
  })

  it('does not count the wait before a mod build ran as build time', async () => {
    withClock()
    let state: 'running' | 'ready' = 'running'
    const saveDuration = mockWithHistory((req) => {
      if (req.path === '/upgrades') {
        return {
          jobs: [
            {
              id: 'job-2',
              requirement: 'Add a pet',
              state,
              steps: 4,
              max_steps: 80,
              message: '',
              created_at: '2026-12-26T08:00:00Z'
            }
          ]
        }
      }
      return []
    })
    view()
    expect(await screen.findByText('Add a pet')).toBeInTheDocument()

    now += 30_000
    state = 'ready'
    refresh()

    await waitFor(() => expect(saveDuration).toHaveBeenCalled())
    expect(saveDuration).toHaveBeenCalledWith('mod-build', 30_000)
  })
})
