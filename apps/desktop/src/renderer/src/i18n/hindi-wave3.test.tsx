import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LocaleProvider, useLocale } from './locale-context'
import { LIBRARY_MESSAGES } from './screens/library'
import { SETTINGS_MESSAGES } from './screens/settings'
import { screenText } from './screens/types'

function Probe(): React.JSX.Element {
  const { locale } = useLocale()
  return (
    <div>
      <h1>{screenText(SETTINGS_MESSAGES, locale, 'heading')}</h1>
      <p>{screenText(SETTINGS_MESSAGES, locale, 'focusTimerHeading')}</p>
      <p>{screenText(LIBRARY_MESSAGES, locale, 'addPdf')}</p>
      <p>
        {screenText(LIBRARY_MESSAGES, locale, 'addedNotice', {
          title: 'Polity.pdf',
          pages: 10,
          chunks: 24
        })}
      </p>
    </div>
  )
}

describe('Hindi UI release Wave 1 (settings + library)', () => {
  it('renders Hindi copy with preserved book titles and numbers', () => {
    render(
      <LocaleProvider locale="hi">
        <Probe />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'सेटिंग्स' })).toBeInTheDocument()
    expect(screen.getByText('फ़ोकस टाइमर')).toBeInTheDocument()
    expect(screen.getByText('PDF जोड़ें')).toBeInTheDocument()
    expect(screen.getByText('“Polity.pdf” जोड़ी गई (10 पृष्ठ, 24 हिस्से)।')).toBeInTheDocument()
  })

  it('keeps exact English copy in en locale', () => {
    render(
      <LocaleProvider locale="en">
        <Probe />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByText('Focus timer')).toBeInTheDocument()
    expect(screen.getByText('Add PDF')).toBeInTheDocument()
    expect(screen.getByText('Added “Polity.pdf” (10 pages, 24 chunks).')).toBeInTheDocument()
  })
})
