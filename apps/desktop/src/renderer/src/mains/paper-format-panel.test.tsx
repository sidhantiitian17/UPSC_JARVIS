import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PaperFormatPanel } from './paper-format-panel'
import { api, ApiError } from '../api/client'

vi.mock('../api/client', () => ({
  api: vi.fn(),
  ApiError: class extends Error {
    constructor(
      public status: number,
      public body: unknown
    ) {
      super('fixture API error')
    }
  }
}))

const body = {
  paper: 'qualifying-hindi',
  year: 2025,
  source_locator: 'My reviewed fixture',
  owner_reviewed: true,
  has_within_group_alternatives: false,
  groups: [
    {
      group_id: 'Q1',
      section: null,
      selected: true,
      parts: [
        { part_id: 'क', marks: 100 },
        { part_id: 'ख', marks: 200 }
      ]
    }
  ]
}
const result = {
  paper: body.paper,
  year: body.year,
  source_locator: body.source_locator,
  groups: body.groups,
  available_marks: 300,
  selected_marks: 300,
  selected_groups: 1,
  nominal_duration_minutes: 180,
  preview_only: true
}
function enter(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Non-GS paper format preview' }))
  for (const label of ['Owner source locator label', 'Group ID 1', 'Section 1']) {
    expect(screen.getByRole('textbox', { name: label })).toHaveAttribute('aria-label', label)
  }
  expect(screen.getByRole('spinbutton', { name: 'Paper year (2016–2026)' })).toHaveAttribute(
    'aria-label',
    'Paper year (2016–2026)'
  )
  fireEvent.change(screen.getByLabelText('Owner source locator label'), {
    target: { value: 'My reviewed fixture' }
  })
  fireEvent.change(screen.getByLabelText('Group ID 1'), { target: { value: 'Q1' } })
  fireEvent.change(screen.getByLabelText('Part IDs and marks 1'), {
    target: { value: 'क, 100\nख, 200' }
  })
  fireEvent.click(screen.getByLabelText('Select group 1'))
}
it('validates only explicit owner-reviewed manifest; never starts a clock or attempt', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(result)
  render(<PaperFormatPanel />)
  enter()
  const button = screen.getByRole('button', { name: 'Validate paper format preview' })
  expect(button).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText(/My edition contains alternatives/))
  expect(screen.getByRole('alert')).toHaveTextContent(/cannot represent/)
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByLabelText(/My edition contains alternatives/))
  fireEvent.click(screen.getByLabelText(/I reviewed this exact edition/))
  fireEvent.click(button)
  expect(
    await screen.findByRole('heading', { name: 'Owner manifest fits the supported format' })
  ).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/mains/paper-format/preview', body)
  expect(screen.getByText(/No timer has started/)).toBeVisible()
  fireEvent.change(screen.getByLabelText('Part IDs and marks 1'), {
    target: { value: 'क, 100\nख, 199' }
  })
  expect(button).toBeDisabled()
  expect(
    screen.queryByRole('heading', { name: 'Owner manifest fits the supported format' })
  ).not.toBeInTheDocument()
})
it('keeps edited manifest after server selection refusal and shows no false fit', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockRejectedValueOnce(
    new ApiError(422, { detail: 'Select Q1 and Q5 plus three other groups.' })
  )
  render(<PaperFormatPanel />)
  enter()
  fireEvent.change(screen.getByLabelText('Paper format'), { target: { value: 'sociology-i' } })
  fireEvent.click(screen.getByLabelText(/I reviewed this exact edition/))
  fireEvent.click(screen.getByRole('button', { name: 'Validate paper format preview' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/Select Q1 and Q5/)
  expect(screen.getByLabelText('Part IDs and marks 1')).toHaveValue('क, 100\nख, 200')
  expect(
    screen.queryByRole('heading', { name: 'Owner manifest fits the supported format' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
