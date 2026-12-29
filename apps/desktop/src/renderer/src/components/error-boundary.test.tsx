import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './error-boundary'

function Flaky({ shouldFail }: { shouldFail: () => boolean }): React.JSX.Element {
  if (shouldFail()) throw new Error('boom sk-secret1234567890123456')
  return <p>Recovered content</p>
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as { jarvis?: unknown }).jarvis
  })

  it('catches screen errors, logs to local crash recovery, and retries cleanly', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const record = vi.fn().mockResolvedValue(undefined)
    ;(window as { jarvis?: unknown }).jarvis = {
      ext: { 'crash-recovery': { record } }
    }

    let fail = true
    function Harness(): React.JSX.Element {
      return (
        <div>
          <nav>Sidebar still works</nav>
          <ErrorBoundary scope="screen" name="mains">
            <Flaky shouldFail={() => fail} />
          </ErrorBoundary>
        </div>
      )
    }

    render(<Harness />)
    expect(screen.getByText('Sidebar still works')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/“mains” screen hit an unexpected error/)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).toMatchObject({
      scope: 'screen',
      name: 'mains',
      errorName: 'Error'
    })

    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Recovered content')).toBeInTheDocument()
  })

  it('keeps the expected slot fallback wording and retry button', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <ErrorBoundary scope="slot" name="broken-panel">
        <Flaky shouldFail={() => true} />
      </ErrorBoundary>
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      /“broken panel” panel could not load\. The rest of this screen still works\./
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
