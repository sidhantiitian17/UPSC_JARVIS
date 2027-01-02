import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './button'

describe('Button', () => {
  it('keeps its label on one line and does not shrink in a flex header', () => {
    render(<Button>Skip all</Button>)
    const button = screen.getByRole('button', { name: 'Skip all' })
    expect(button.className).toContain('whitespace-nowrap')
    expect(button.className).toContain('shrink-0')
  })
})
