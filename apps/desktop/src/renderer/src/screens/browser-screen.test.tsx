import { fireEvent, render, screen } from '@testing-library/react'
import { it, expect } from 'vitest'
import { BrowserScreen } from './browser-screen'

it('reserves a JARVIS feed only on YouTube', () => {
  render(<BrowserScreen />)
  fireEvent.click(screen.getByRole('button', { name: 'YouTube' }))
  expect(screen.getByRole('region', { name: 'JARVIS feed' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'YouTube Music' }))
  expect(screen.queryByRole('region', { name: 'JARVIS feed' })).toBeNull()
})
