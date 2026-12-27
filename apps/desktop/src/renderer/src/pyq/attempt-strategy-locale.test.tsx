import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { AttemptStrategyPanel } from './attempt-strategy-panel'

it('switches EN-HI-EN without losing scenario inputs or changing fractions and local refusal', () => {
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <AttemptStrategyPanel onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  for (const [label, value] of [
    ['Correct points', '2'],
    ['Wrong deduction', '2/3'],
    ['Scenario A correct', '60'],
    ['Scenario A wrong', '20'],
    ['Scenario A skipped', '20'],
    ['Scenario B correct', '63'],
    ['Scenario B wrong', '27'],
    ['Scenario B skipped', '10']
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Compare scenarios' }))
  expect(screen.getByRole('status')).toHaveTextContent('B minus A: 4/3 points')
  rerender(view('hi'))
  expect(screen.getByRole('status')).toHaveTextContent('B में से A घटाएँ: 4/3 अंक')
  expect(screen.getByLabelText('परिदृश्य A सही')).toHaveValue('60')
  fireEvent.change(screen.getByLabelText('परिदृश्य B छोड़े'), { target: { value: '11' } })
  fireEvent.click(screen.getByRole('button', { name: 'परिदृश्यों की तुलना करें' }))
  expect(screen.getByRole('alert')).toHaveTextContent(
    'दोनों परिदृश्यों में प्रश्नों की कुल संख्या समान होनी चाहिए।'
  )
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  rerender(view('en'))
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Both scenarios must have the same total questions.'
  )
})
