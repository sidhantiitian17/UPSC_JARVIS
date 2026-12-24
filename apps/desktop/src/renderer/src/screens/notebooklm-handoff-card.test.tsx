import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { NotebookLmHandoffCard } from './notebooklm-handoff-card'

describe('NotebookLM handoff', () => {
  it('discloses cloud and source limits before exposing any destination', () => {
    const { container } = render(<NotebookLmHandoffCard />)
    const card = within(screen.getByRole('region', { name: 'NotebookLM' }))
    expect(card.getByText(/Google.s cloud/)).toBeInTheDocument()
    expect(card.getByText(/not files saved from Telegram/i)).toBeInTheDocument()
    expect(card.getByText(/JARVIS does not send your files/i)).toBeInTheDocument()
    expect(card.getByRole('checkbox')).not.toBeChecked()
    expect(card.queryByRole('link')).not.toBeInTheDocument()
    expect(container.querySelector('input[type="file"]')).not.toBeInTheDocument()
    expect(container.querySelector('iframe, webview, form')).not.toBeInTheDocument()
  })

  it('makes only the official landing address available, then revokes it on uncheck or remount', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<NotebookLmHandoffCard />)
    const acknowledge = screen.getByRole('checkbox', { name: /only upload/i })
    await user.tab()
    expect(acknowledge).toHaveFocus()
    await user.keyboard(' ')
    expect(screen.getAllByRole('link')).toHaveLength(1)
    const launch = screen.getByRole('link', { name: /open notebooklm in my browser/i })
    expect(launch).toHaveAttribute('href', 'https://notebook.google.com/')
    expect(launch).toHaveAttribute('target', '_blank')
    expect(launch).toHaveAttribute('rel', 'noopener noreferrer')
    await user.tab()
    expect(launch).toHaveFocus()
    await user.click(acknowledge)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    await user.click(acknowledge)
    unmount()
    render(<NotebookLmHandoffCard />)
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
