import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import { AppRoutes } from '../routes'
import { LocaleProvider } from '../i18n/locale-context'

function LocationProbe(): React.JSX.Element {
  const { pathname } = useLocation()
  return <output data-testid="location">{pathname}</output>
}

it('keeps the real unknown route and sidebar recovery across English, Hindi and English', () => {
  const layout = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter initialEntries={['/missing-route']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>
    </LocaleProvider>
  )
  const rr = render(layout('en'))
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  expect(screen.getByText('Use the sidebar to go back to a screen.')).toBeVisible()
  rr.rerender(layout('hi'))
  expect(screen.getByRole('heading', { name: 'पृष्ठ नहीं मिला' })).toBeVisible()
  expect(screen.getByText('किसी स्क्रीन पर लौटने के लिए साइडबार का उपयोग करें।')).toBeVisible()
  expect(screen.getByTestId('location')).toHaveTextContent('/missing-route')
  const nav = screen.getByRole('navigation')
  expect(
    within(nav)
      .getAllByRole('link')
      .some((link) => link.getAttribute('href') === '/today')
  ).toBe(true)
  rr.rerender(layout('en'))
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  expect(screen.getByTestId('location')).toHaveTextContent('/missing-route')
})
