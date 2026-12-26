import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BackgroundProgressStrip } from './background-progress-strip'
import {
  BackgroundProgressProvider,
  useBackgroundProgress
} from '../background-progress/progress-context'
import { useEffect } from 'react'

function Seed({ onCancel, done = false }: { onCancel?: () => void; done?: boolean }): null {
  const { upsertTask, registerCancel, markDone } = useBackgroundProgress()
  useEffect(() => {
    upsertTask({
      id: 'mod-1',
      kind: 'mod-build',
      title: 'Building Focus Mod',
      state: 'running',
      startedAt: Date.now() - 10_000,
      updatedAt: Date.now(),
      current: 16,
      total: null,
      limit: 80,
      unit: 'steps',
      phase: 'Editing layout',
      closeBehavior: 'stops',
      cancelable: Boolean(onCancel)
    })
    if (onCancel) return registerCancel('mod-1', onCancel)
    return undefined
  }, [upsertTask, registerCancel, onCancel])

  useEffect(() => {
    if (done) markDone('mod-1')
  }, [done, markDone])
  return null
}

describe('BackgroundProgressStrip', () => {
  it('renders nothing when no background tasks exist', () => {
    const { container } = render(
      <BackgroundProgressProvider>
        <BackgroundProgressStrip compact={false} />
      </BackgroundProgressProvider>
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows honest step count, keep-open guidance, close behavior, and cancel button', () => {
    const cancel = vi.fn()
    render(
      <BackgroundProgressProvider>
        <Seed onCancel={cancel} />
        <BackgroundProgressStrip compact={false} />
      </BackgroundProgressProvider>
    )

    expect(screen.getByText('Building Focus Mod')).toBeInTheDocument()
    expect(screen.getByText('Step 16 · Editing layout')).toBeInTheDocument()
    expect(screen.getByText(/Time left not known yet/i)).toBeInTheDocument()
    expect(screen.getByText(/Keep laptop on and the app open/i)).toBeInTheDocument()
    expect(screen.getByText(/Closing the app stops this task/i)).toBeInTheDocument()
    // Never displays fake 20% from 16/80 limit.
    expect(screen.queryByText(/20%/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Cancel Building Focus Mod/i }))
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('stays compact during focus mode without popups or keep-open wall of text', () => {
    render(
      <BackgroundProgressProvider>
        <Seed />
        <BackgroundProgressStrip compact />
      </BackgroundProgressProvider>
    )
    expect(screen.getByText('Building Focus Mod')).toBeInTheDocument()
    expect(screen.queryByText(/Keep laptop on and the app open/i)).not.toBeInTheDocument()
  })

  it('shows completed state with dismiss button when a task finishes', () => {
    render(
      <BackgroundProgressProvider>
        <Seed done />
        <BackgroundProgressStrip compact={false} />
      </BackgroundProgressProvider>
    )
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Building Focus Mod: completed')
    fireEvent.click(screen.getByRole('button', { name: /Dismiss Building Focus Mod/i }))
    expect(screen.queryByText('Building Focus Mod')).not.toBeInTheDocument()
  })
})
