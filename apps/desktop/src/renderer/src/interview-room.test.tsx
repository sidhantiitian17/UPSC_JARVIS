import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from './routes'
import { InterviewScreen } from './screens/interview-screen'
import { LocaleProvider } from './i18n/locale-context'

function openInterview(): void {
  render(
    <MemoryRouter initialEntries={['/']}>
      <AppRoutes />
    </MemoryRouter>
  )
  click('Interview', 'link')
}

function click(name: string, role: 'button' | 'link' = 'button'): void {
  fireEvent.click(screen.getByRole(role, { name }))
}

function fill(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } })
}

describe('Interview Room route', () => {
  it('opens a setup checklist without access to recording or location devices', () => {
    openInterview()
    expect(screen.getByRole('heading', { name: 'Interview Room', level: 1 })).toBeInTheDocument()
    click('Optional setup checklist', 'button')
    expect(screen.getByText(/check that your face is well lit/i)).toBeInTheDocument()
    expect(screen.getByText(/no microphone or camera is used/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /mic|camera|record/i })).not.toBeInTheDocument()
  })

  it('starts with an original general prompt and changes the question style', () => {
    openInterview()
    fireEvent.change(screen.getByLabelText('Panel style'), { target: { value: 'rapid' } })
    click('Start text practice')
    expect(screen.getByRole('heading', { name: 'Question 1 of 3' })).toHaveFocus()
    expect(
      screen.getByText('Name one public problem you would like to understand better.')
    ).toBeInTheDocument()
    expect(screen.getByText(/original practice questions, not predictions/i)).toBeInTheDocument()
  })

  it('offers a stern panel that challenges without insults', () => {
    openInterview()
    fill('Hobby or interest', 'Tent folding')
    fireEvent.change(screen.getByLabelText('Panel style'), { target: { value: 'stern' } })
    click('Start text practice')
    expect(screen.getByText(/convince us that this is a real interest/i)).toBeInTheDocument()
    fill('Private answer draft', 'x')
    click('Next question (clears draft)')
    expect(screen.getByText(/do you obey, yes or no/i)).toBeInTheDocument()
  })

  it('works through a personalized, bounded sequence and clears drafts intentionally', () => {
    openInterview()
    fill('Home area', '  Imaginary District  ')
    fill('Education or work', 'Paper engineering')
    fireEvent.change(screen.getByLabelText('Panel style'), { target: { value: 'probing' } })
    click('Start text practice')
    expect(screen.getByRole('heading', { name: 'Question 1 of 3' })).toHaveAccessibleDescription(
      'Topic: Imaginary District What trade-off would you examine before proposing a change here?'
    )
    expect(screen.getByText('Imaginary District')).toBeInTheDocument()
    expect(
      screen.getByText('What trade-off would you examine before proposing a change here?')
    ).toBeInTheDocument()
    fill('Private answer draft', 'An ephemeral answer')
    click('Next question (clears draft)')
    expect(screen.queryByText('Imaginary District')).not.toBeInTheDocument()
    expect(screen.getByText('Paper engineering')).toBeInTheDocument()
    expect(screen.getByLabelText('Private answer draft')).toHaveValue('')
    expect(screen.getByRole('heading', { name: 'Question 2 of 3' })).toHaveFocus()
    click('Next question (clears draft)')
    click('Finish and clear')
    expect(screen.getByLabelText('Home area')).toHaveValue('')
    expect(screen.getByText('Practice cleared.')).toBeInTheDocument()
  })

  it('does not persist private data or require a provider and loses it when the route is left', () => {
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    try {
      openInterview()
      writes.mockClear()
      fill('Hobby or interest', 'Tent folding')
      click('Start text practice')
      fill('Private answer draft', 'Never persist this.')
      expect(writes).not.toHaveBeenCalled()
      click('Today', 'link')
      click('Interview', 'link')
      expect(screen.getByLabelText('Hobby or interest')).toHaveValue('')
      expect(
        within(screen.getByRole('main')).queryByText('Never persist this.')
      ).not.toBeInTheDocument()
    } finally {
      writes.mockRestore()
    }
  })
})

it('changes authored interview controls with locale without translating or losing DAF themes, questions or draft', () => {
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <InterviewScreen />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  fill('Hobby or interest', 'Tent folding')
  fireEvent.change(screen.getByLabelText('Panel style'), { target: { value: 'stern' } })
  view.rerender(draw('hi'))
  expect(screen.getByLabelText('शौक या रुचि')).toHaveValue('Tent folding')
  expect(screen.getByLabelText('पैनल शैली')).toHaveValue('stern')
  click('पाठ्य अभ्यास शुरू करें')
  expect(screen.getByRole('heading', { name: 'प्रश्न 1 / 3' })).toBeInTheDocument()
  expect(screen.getByText('Tent folding')).toBeInTheDocument()
  const original = 'Convince us that this is a real interest and not a line written for the form.'
  expect(screen.getByText(original)).toBeInTheDocument()
  fill('निजी उत्तर का मसौदा', 'Private exact draft')
  view.rerender(draw('en'))
  expect(screen.getByText(original)).toBeInTheDocument()
  expect(screen.getByLabelText('Private answer draft')).toHaveValue('Private exact draft')
  click('Finish and clear')
  expect(screen.getByLabelText('Hobby or interest')).toHaveValue('')
})
