import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
})
