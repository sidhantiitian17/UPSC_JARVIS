import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Coaching } from './coaching'
import { LocaleProvider } from '../i18n/locale-context'

afterEach(cleanup)
it('uses only available checks and separates frame times from answer totals', () => {
  const frames = [
    { seconds: 1.25, contact: 100, upright: 100, fidget: null, yaw: 0, pitch: 0, roll: 0 },
    { seconds: 1.5, contact: 50, upright: 100, fidget: 0, yaw: 25, pitch: 0, roll: 0 }
  ]
  const view = render(<Coaching frames={frames} />)
  expect(screen.getByText(/Practice score: 75\/100/)).toBeInTheDocument()
  expect(screen.getByText(/Audio unavailable/)).toBeInTheDocument()
  expect(screen.getByText(/1.25 s.*unavailable/)).toBeInTheDocument()
  expect(screen.getByText(/1.50 s.*25°/)).toBeInTheDocument()
  view.rerender(
    <Coaching
      frames={frames}
      speech={{
        kind: 'transcribed',
        text: 'Yes',
        wpm: 120,
        pauses: 1,
        fillers: [],
        pitchVariationHz: null
      }}
    />
  )
  expect(screen.getByText(/Practice score: 88\/100/)).toBeInTheDocument()
  expect(screen.getByText(/look back at the lens/i)).toBeInTheDocument()
})

it('shows the same measured score and null/zero distinction in both locales', () => {
  const frame = {
    seconds: 1.25,
    contact: 50,
    upright: 100,
    fidget: null,
    yaw: 0,
    pitch: 0,
    roll: 0
  }
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <Coaching frames={[frame]} />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  expect(screen.getByText('Practice score: 75/100')).toBeVisible()
  view.rerender(draw('hi'))
  expect(screen.getByText('अभ्यास स्कोर: 75/100')).toBeVisible()
  expect(screen.getByText(/ऑडियो उपलब्ध नहीं/)).toBeVisible()
  expect(screen.getByText(/1.25 s.*हाथ अनुपलब्ध/)).toBeInTheDocument()
  view.rerender(draw('en'))
  expect(screen.getByText('Practice score: 75/100')).toBeVisible()
})
