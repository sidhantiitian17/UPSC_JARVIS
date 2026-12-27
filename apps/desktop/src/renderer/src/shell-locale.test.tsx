import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import type { Locale } from './i18n/catalogue'
import { LocaleProvider } from './i18n/locale-context'
import { Shell } from './Shell'
import { SIDE_PANEL_KEY } from './use-side-panel'

const shell = (locale: Locale): React.JSX.Element => (
  <LocaleProvider locale={locale}>
    <MemoryRouter>
      <Shell />
    </MemoryRouter>
  </LocaleProvider>
)

afterEach(() => localStorage.clear())

it('localizes distraction-free controls without leaving the mode or changing the side panel', async () => {
  const user = userEvent.setup()
  const view = render(shell('hi'))
  const enter = screen.getByRole('button', { name: 'फ़ोकस मोड' })
  expect(enter).toHaveTextContent('फ़ोकस मोड')
  await user.click(enter)
  expect(screen.getByRole('button', { name: 'फ़ोकस मोड से बाहर निकलें (Esc)' })).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()

  view.rerender(shell('en'))
  expect(screen.getByRole('button', { name: 'Leave distraction-free mode (Esc)' })).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()

  await user.keyboard('{Escape}')
  expect(screen.getByRole('navigation')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Hide side panel' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(localStorage.getItem(SIDE_PANEL_KEY)).toBeNull()

  view.rerender(shell('hi'))
  expect(screen.getByRole('button', { name: 'फ़ोकस मोड' })).toBeVisible()
})
