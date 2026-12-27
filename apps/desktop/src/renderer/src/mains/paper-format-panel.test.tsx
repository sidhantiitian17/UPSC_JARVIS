import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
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

it('requires one owner-selected whole Essay from each section, not a fixed candidate count', async () => {
  vi.mocked(api).mockReset()
  const essay = {
    ...body,
    paper: 'essay',
    groups: [
      { group_id: 'Q7', section: 'B', selected: true, parts: [{ part_id: 'whole', marks: 125 }] },
      { group_id: 'Q2', section: 'A', selected: false, parts: [{ part_id: 'whole', marks: 125 }] },
      { group_id: 'Q4', section: 'A', selected: true, parts: [{ part_id: 'whole', marks: 125 }] }
    ]
  }
  vi.mocked(api).mockResolvedValueOnce({
    ...result,
    paper: 'essay',
    groups: essay.groups,
    available_marks: 375,
    selected_marks: 250,
    selected_groups: 2
  })
  render(<PaperFormatPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Non-GS paper format preview' }))
  fireEvent.change(screen.getByLabelText('Paper format'), { target: { value: 'essay' } })
  fireEvent.change(screen.getByLabelText('Owner source locator label'), {
    target: { value: 'My reviewed fixture' }
  })
  for (const [i, group] of essay.groups.entries()) {
    if (i > 0) fireEvent.click(screen.getByRole('button', { name: 'Add question group' }))
    fireEvent.change(screen.getByLabelText('Group ID ' + (i + 1)), {
      target: { value: group.group_id }
    })
    fireEvent.change(screen.getByLabelText('Section ' + (i + 1)), {
      target: { value: group.section }
    })
    fireEvent.change(screen.getByLabelText('Part IDs and marks ' + (i + 1)), {
      target: { value: 'whole, 125' }
    })
  }
  fireEvent.click(screen.getByLabelText('Select group 2'))
  fireEvent.click(screen.getByLabelText('Select group 3'))
  fireEvent.click(screen.getByLabelText(/I reviewed this exact edition/))
  const validate = screen.getByRole('button', { name: 'Validate paper format preview' })
  expect(validate).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Select group 2'))
  fireEvent.click(screen.getByLabelText('Select group 1'))
  fireEvent.change(screen.getByLabelText('Part IDs and marks 1'), {
    target: { value: 'whole, 124' }
  })
  fireEvent.click(screen.getByLabelText(/I reviewed this exact edition/))
  expect(validate).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Part IDs and marks 1'), {
    target: { value: 'whole, 125' }
  })
  fireEvent.click(screen.getByLabelText(/I reviewed this exact edition/))
  expect(validate).toBeEnabled()
  fireEvent.click(validate)
  expect(
    await screen.findByRole('heading', { name: 'Owner manifest fits the supported format' })
  ).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/mains/paper-format/preview', essay)
})

it('preserves the private manifest and explicit preview gate across EN-HI-EN', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(result)
  const mounted = render(
    <LocaleProvider locale="en">
      <PaperFormatPanel />
    </LocaleProvider>
  )
  enter()
  expect(api).not.toHaveBeenCalled()
  mounted.rerender(
    <LocaleProvider locale="hi">
      <PaperFormatPanel />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('स्रोत का निजी नाम')).toHaveValue('My reviewed fixture')
  expect(screen.getByLabelText('समूह 1 की ID')).toHaveValue('Q1')
  expect(screen.getByLabelText('समूह 1 के भागों की ID और अंक')).toHaveValue('क, 100\nख, 200')
  expect(screen.getByLabelText('समूह 1 चुनें')).toBeChecked()
  const confirm = screen.getByRole('checkbox', { name: /मैंने इसी संस्करण की समीक्षा की है/ })
  const validate = screen.getByRole('button', { name: 'पेपर प्रारूप की जाँच करें' })
  expect(validate).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  fireEvent.click(validate)
  expect(
    await screen.findByRole('heading', { name: 'आपका प्रारूप समर्थित नियमों से मेल खाता है' })
  ).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/mains/paper-format/preview', body)
  expect(screen.getByText(/कोई टाइमर शुरू नहीं हुआ/)).toBeVisible()
  mounted.rerender(
    <LocaleProvider locale="en">
      <PaperFormatPanel />
    </LocaleProvider>
  )
  expect(
    screen.getByRole('heading', { name: 'Owner manifest fits the supported format' })
  ).toBeVisible()
  expect(screen.getByLabelText('Part IDs and marks 1')).toHaveValue('क, 100\nख, 200')
  expect(api).toHaveBeenCalledTimes(1)
})
