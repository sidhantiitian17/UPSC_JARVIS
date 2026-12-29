import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import ForecastSlot from './pyq.bottom.95.forecast-preview'

const gate = vi.hoisted(() => ({
  privacyRevision: 0, privacyPending: false, privacyUncertain: false, annotationsLocked: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../forecast/forecast-preview-workspace', () => ({
  ForecastPreviewWorkspace: ({ scope }: { scope: string }) => <div>{scope}</div>
}))

it('opens only on request, offers all paper scopes, and closes during privacy changes', () => {
  const { rerender } = render(<ForecastSlot />)
  expect(screen.queryByText('prelims:gs1')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Open forecast preview' }))
  expect(screen.getAllByRole('option')).toHaveLength(11)
  expect(screen.getByText('prelims:gs1')).toBeVisible()
  fireEvent.change(screen.getByRole('combobox', { name: 'Practice paper' }), {
    target: { value: 'mains:optional1' }
  })
  expect(screen.getByText('mains:optional1')).toBeVisible()
  gate.privacyPending = true
  rerender(<ForecastSlot />)
  expect(screen.queryByText('mains:optional1')).toBeNull()
  gate.privacyPending = false
  gate.privacyRevision++
  rerender(<ForecastSlot />)
  expect(screen.getByRole('button', { name: 'Open forecast preview' })).toBeVisible()
  expect(screen.queryByText('mains:optional1')).toBeNull()
})
