import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { SCREENS } from '@jarvis/shared'
import { AppRoutes } from './routes'

function renderAt(path = '/'): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>
  )
}

describe('app shell', () => {
  it('lists every screen in the sidebar in the shared order', () => {
    renderAt()
    const nav = screen.getByRole('navigation', { name: /main/i })
    const hrefs = within(nav)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(SCREENS.map((s) => `/${s}`))
  })

  it('opens Today by default', () => {
    renderAt('/')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/today/i)
  })

  it.each(
    SCREENS.filter(
      (s) =>
        s !== 'settings' &&
        s !== 'agent' &&
        s !== 'syllabus' &&
        s !== 'study' &&
        s !== 'today' &&
        s !== 'insights' &&
        s !== 'pyq' &&
        s !== 'mains' &&
        s !== 'interview' &&
        s !== 'mods' &&
        s !== 'ca'
    )
  )('screen "%s" has a heading, an empty state and exactly one primary action', (id) => {
    renderAt(`/${id}`)
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByTestId('empty-state')).toBeInTheDocument()
    const primary = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('data-variant') === 'primary')
    expect(primary).toHaveLength(1)
  })

  it('navigates when a sidebar link is clicked and marks it current', async () => {
    renderAt('/today')
    const nav = screen.getByRole('navigation', { name: /main/i })
    await userEvent.click(within(nav).getByRole('link', { name: /syllabus/i }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/syllabus/i)
    expect(within(nav).getByRole('link', { name: /syllabus/i })).toHaveAttribute(
      'aria-current',
      'page'
    )
  })

  it('lets keyboard users bypass the sidebar without changing routes', async () => {
    renderAt('/today')
    const user = userEvent.setup()
    await user.tab()
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('main')).toHaveFocus()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/today/i)
  })

  it('supports keyboard arrival, dismissal, re-entry and activation of compact navigation labels', async () => {
    renderAt('/today')
    const nav = screen.getByRole('navigation', { name: /main/i })
    const today = within(nav).getByRole('link', { name: 'Today' })
    const study = within(nav).getByRole('link', { name: 'Study' })
    const user = userEvent.setup()
    await user.tab() // skip link
    await user.tab()
    expect(today).toHaveFocus()
    expect(today).toHaveAttribute('aria-current', 'page')
    expect(today).toHaveAttribute('data-label-dismissed', 'false')
    expect(within(today).getByText('Today')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(today).toHaveAttribute('data-label-dismissed', 'true')
    expect(today).toHaveFocus()
    await user.tab()
    expect(study).toHaveFocus()
    expect(study).toHaveAttribute('data-label-dismissed', 'false')
    await user.tab({ shift: true })
    expect(today).toHaveAttribute('data-label-dismissed', 'false')
    await user.tab()
    await user.keyboard('{Enter}')
    expect(study).toHaveAttribute('aria-current', 'page')
    expect(today).not.toHaveAttribute('aria-current')
  })

  it('can dismiss a hovered compact navigation label with Escape without moving focus', async () => {
    renderAt('/today')
    const nav = screen.getByRole('navigation', { name: /main/i })
    const ca = within(nav).getByRole('link', { name: 'Current Affairs' })
    const user = userEvent.setup()
    await user.hover(ca)
    expect(ca).toHaveAttribute('data-label-dismissed', 'false')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(ca).toHaveAttribute('data-label-dismissed', 'true')
    await user.unhover(ca)
    await user.hover(ca)
    expect(ca).toHaveAttribute('data-label-dismissed', 'false')
  })

  it('shows a friendly not-found screen for unknown routes', () => {
    renderAt('/nope')
    expect(screen.getByText(/not found/i)).toBeInTheDocument()
  })
})
