import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { DirectiveCoach } from './directive-coach'
import { detectDirective } from './directive-guide'

describe('offline Mains directive guide', () => {
  it.each([
    ['Discuss a fictional civic issue.', 'Discuss'],
    ['CRITICALLY EXAMINE the proposed rule.', 'Critically examine'],
    ['Analyse the change in the invented dataset.', 'Analyse'],
    ['Analyze the change in the invented dataset.', 'Analyse'],
    ['Compare and contrast two fictional plans.', 'Compare and contrast'],
    ['Comment on the fictional example.', 'Comment'],
    ['Evaluate a fictional plan using explicit criteria.', 'Evaluate']
  ])('suggests the exact leading phrase for %s', (prompt, directive) => {
    expect(detectDirective(prompt).suggestion).toBe(directive)
  })

  it.each([
    'Discuss the proposal and evaluate its results.',
    'Explain a fictional event. Comment on an effect.',
    'What is the scope of this policy?',
    'Discussion of this subject is ongoing.',
    'A report said "Discuss this case."'
  ])('does not guess a unique directive for %s', (prompt) => {
    expect(detectDirective(prompt).suggestion).toBeNull()
  })

  it('offers a manual guide without turning it into an official score or answer', async () => {
    render(<DirectiveCoach prompt="Discuss the proposal and evaluate its results." />)
    await userEvent.click(screen.getByText('Directive coach'))
    expect(screen.getByText(/choose a guide manually/i)).toBeVisible()
    expect(screen.queryByText('Suggested starting point: Discuss')).not.toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Choose a directive guide'), 'Evaluate')
    expect(screen.getByText(/evidence and explicit criteria/i)).toBeVisible()
    expect(screen.getByText(/not official guidance or a score/i)).toBeVisible()
  })

  it('clears a manual guide when a new exact prompt is opened', async () => {
    const { rerender } = render(<DirectiveCoach prompt="Unknown first prompt." />)
    await userEvent.click(screen.getByText('Directive coach'))
    await userEvent.selectOptions(screen.getByLabelText('Choose a directive guide'), 'Evaluate')
    expect(screen.getByLabelText('Choose a directive guide')).toHaveValue('Evaluate')
    rerender(<DirectiveCoach prompt="Discuss a distinct synthetic question." />)
    await userEvent.click(screen.getByText('Directive coach'))
    expect(screen.getByLabelText('Choose a directive guide')).toHaveValue('Discuss')
    expect(screen.queryByText(/evidence and explicit criteria/i)).not.toBeInTheDocument()
  })
})

it('keeps manually chosen directive and original guide across EN-HI-EN', () => {
  const prompt = 'Discuss the proposal and evaluate its results.'
  const mounted = render(
    <LocaleProvider locale="en">
      <DirectiveCoach prompt={prompt} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByText('Directive coach'))
  fireEvent.change(screen.getByLabelText('Choose a directive guide'), {
    target: { value: 'Evaluate' }
  })
  const guide = screen.getByText(
    /Reach a reasoned judgement using evidence and explicit criteria/
  ).textContent
  mounted.rerender(
    <LocaleProvider locale="hi">
      <DirectiveCoach prompt={prompt} />
    </LocaleProvider>
  )
  expect(screen.getByText('निर्देश शब्द मार्गदर्शक')).toBeVisible()
  expect(screen.getByLabelText('निर्देश शब्द की मार्गदर्शिका चुनें')).toHaveValue('Evaluate')
  expect(screen.getByText(guide!)).toBeVisible()
  fireEvent.change(screen.getByLabelText('निर्देश शब्द की मार्गदर्शिका चुनें'), {
    target: { value: 'Discuss' }
  })
  mounted.rerender(
    <LocaleProvider locale="en">
      <DirectiveCoach prompt={prompt} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('Choose a directive guide')).toHaveValue('Discuss')
  expect(screen.getByText(/Develop a rounded account/)).toBeVisible()
})
