import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ExamPaper, PaperMainsQuestion } from './exam-paper'

it('prints heading, subtitle, honesty note, meta, instructions and end mark', () => {
  render(
    <ExamPaper
      ariaLabel="Practice paper"
      title="Civil Services (Preliminary) Examination — PYQ practice paper"
      subtitle="General Studies Paper-I"
      note="Mixed previous-year questions assembled for practice — not an official UPSC paper."
      meta={[
        { label: 'Time Allowed', value: '30 minutes' },
        { label: 'Maximum Marks', value: '4' }
      ]}
      instructionsHeading="Instructions"
      instructions={['Each question carries 2 marks.']}
      footer="— End of this practice set —"
    >
      <p>1. Which rivers meet?</p>
    </ExamPaper>
  )
  const sheet = screen.getByRole('region', { name: 'Practice paper' })
  expect(sheet).toHaveAttribute('data-exam-paper')
  expect(screen.getByRole('heading', { name: /PYQ practice paper/ })).toBeVisible()
  expect(screen.getByText('General Studies Paper-I')).toBeVisible()
  expect(screen.getByText(/not an official UPSC paper/)).toBeVisible()
  expect(screen.getByText('Time Allowed: 30 minutes')).toBeVisible()
  expect(screen.getByText('Maximum Marks: 4')).toBeVisible()
  expect(screen.getByText('Each question carries 2 marks.')).toBeVisible()
  expect(screen.getByText('— End of this practice set —')).toBeVisible()
})

it('omits meta, instructions and footer the caller cannot honestly supply', () => {
  render(
    <ExamPaper ariaLabel="Practice paper" title="Practice question">
      <p>Q.1 Discuss.</p>
    </ExamPaper>
  )
  expect(screen.queryByText(/Maximum Marks/)).toBeNull()
  expect(screen.queryByText(/End of/)).toBeNull()
})

it('prints a Mains question with Q. number, word limit and margin marks', () => {
  render(
    <PaperMainsQuestion
      number={11}
      prompt="Discuss the role of rivers."
      marks={15}
      answerInWords="(Answer in 250 words)"
    />
  )
  expect(screen.getByText('Q.11')).toBeVisible()
  expect(screen.getByText(/Discuss the role of rivers\./)).toHaveTextContent(
    '(Answer in 250 words)'
  )
  expect(screen.getByLabelText('15 marks')).toHaveTextContent('15')
})
