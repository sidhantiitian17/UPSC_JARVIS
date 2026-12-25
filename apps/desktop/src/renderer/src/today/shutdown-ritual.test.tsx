import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ShutdownRitual } from './shutdown-ritual'

const gate = vi.hoisted(() => ({
  privacyRevision: 0,
  gateRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  annotationsLocked: false
}))
const timer = vi.hoisted(() => ({ state: { status: 'idle' } }))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../timer/timer-context', () => ({ useTimer: () => timer }))
vi.mock('../review/review-session', () => ({
  ReviewSession: ({
    onClose,
    onShutdownDone
  }: {
    onClose: () => void
    onShutdownDone: () => void
  }) => (
    <>
      <button onClick={onClose}>Cancel recall</button>
      <button onClick={onShutdownDone}>Finish recall</button>
    </>
  )
}))
vi.mock('./intention-handoff', () => ({
  TomorrowIntention: () => <p>Existing explicit intention form</p>
}))

describe('shutdown ritual', () => {
  it('gates tomorrow’s intention behind a distinct handoff and resets on privacy changes', () => {
    const view = render(<ShutdownRitual />)
    fireEvent.click(screen.getByRole('button', { name: 'Start shutdown recall' }))
    expect(screen.queryByText('Existing explicit intention form')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Finish recall' }))
    expect(screen.getByText('Existing explicit intention form')).toBeInTheDocument()
    gate.privacyRevision++
    view.rerender(<ShutdownRitual />)
    expect(screen.queryByText('Existing explicit intention form')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start shutdown recall' }))
    gate.privacyPending = true
    view.rerender(<ShutdownRitual />)
    expect(screen.queryByRole('button', { name: 'Cancel recall' })).not.toBeInTheDocument()
    gate.privacyPending = false
    view.rerender(<ShutdownRitual />)
    expect(screen.getByRole('button', { name: 'Start shutdown recall' })).toBeInTheDocument()
  })
})
