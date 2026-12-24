import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { Shell } from '../Shell'

describe('distraction-free mode', () => {
  it('hides the sidebar and Escape always brings it back', async () => {
    render(
      <MemoryRouter>
        <Shell />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Distraction-free mode' }))
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /leave distraction-free/i })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('navigation')).toBeInTheDocument()
  })
})
