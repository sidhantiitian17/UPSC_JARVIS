import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PrivateMockPanel } from './private-mock-panel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('requires permission, expires edited previews, and clears private state when closed', () => {
  const fetchCalls = vi.spyOn(globalThis, 'fetch')
  const storageWrites = vi.spyOn(Storage.prototype, 'setItem')
  const view = render(<PrivateMockPanel onBack={() => view.unmount()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Load a format example' }))
  const validate = screen.getByRole('button', { name: 'Validate and preview' })
  expect(validate).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I wrote these questions/ }))
  fireEvent.click(validate)
  expect(screen.getByText('1 validated question')).toBeInTheDocument()
  const input = screen.getByRole('textbox', { name: /Questions as JSON/ })
  fireEvent.change(input, { target: { value: '[]' } })
  expect(screen.getByRole('button', { name: 'Start practice' })).toBeDisabled()
  fireEvent.click(validate)
  expect(screen.getByRole('alert')).toHaveTextContent('1 to 50')
  fireEvent.click(screen.getByRole('button', { name: 'Close and discard mock' }))
  render(<PrivateMockPanel onBack={vi.fn()} />)
  expect(screen.getByRole('textbox', { name: /Questions as JSON/ })).toHaveValue('')
  expect(screen.getByRole('checkbox', { name: /I wrote these questions/ })).not.toBeChecked()
  expect(fetchCalls).not.toHaveBeenCalled()
  expect(storageWrites).not.toHaveBeenCalled()
})

it('does not reveal the key during practice and ignores a late answer even before a timer tick', () => {
  vi.useFakeTimers()
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(10)
  render(<PrivateMockPanel onBack={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Load a format example' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /I wrote these questions/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Validate and preview' }))
  fireEvent.change(screen.getByRole('textbox', { name: /Minutes/ }), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start practice' }))
  expect(screen.getByRole('timer')).toHaveTextContent('1:00')
  expect(screen.queryByText(/your answer key/)).not.toBeInTheDocument()
  monotonic.mockReturnValue(60_010)
  fireEvent.click(screen.getByRole('radio', { name: 'C. Triangle' }))
  expect(screen.getByRole('status')).toHaveTextContent(
    '0.00 / 2.00 marks · 0 correct · 0 wrong · 1 skipped'
  )
})

it('switches EN-HI-EN in a timed private mock with unchanged selected answer and marks, no persistence or egress', () => {
  const fetchCalls = vi.spyOn(globalThis, 'fetch')
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PrivateMockPanel onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Load a format example' }))
  rerender(view('hi'))
  expect(screen.getByRole('button', { name: 'जाँचें और पूर्वावलोकन देखें' })).toBeDisabled()
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैंने ये प्रश्न लिखे हैं या इन्हें इस्तेमाल करने की अनुमति है।'
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'जाँचें और पूर्वावलोकन देखें' }))
  expect(screen.getByText('1 जाँचा गया प्रश्न')).toBeVisible()
  fireEvent.change(screen.getByRole('textbox', { name: 'मिनट (बिना टाइमर के खाली छोड़ें)' }), {
    target: { value: '1' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'अभ्यास शुरू करें' }))
  expect(screen.getByText('Which shape has three straight sides?')).toBeVisible()
  expect(screen.getByRole('timer')).toHaveTextContent('1:00')
  fireEvent.click(screen.getByRole('radio', { name: 'C. Triangle' }))
  rerender(view('en'))
  expect(screen.getByRole('radio', { name: 'C. Triangle' })).toBeChecked()
  expect(screen.getByRole('timer')).toHaveTextContent('1:00')
  rerender(view('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'पूरा करें और स्कोर देखें' }))
  expect(screen.getByRole('status')).toHaveTextContent('2.00 / 2.00 अंक · 1 सही · 0 गलत · 0 छोड़े')
  rerender(view('en'))
  expect(screen.getByRole('status')).toHaveTextContent(
    '2.00 / 2.00 marks · 1 correct · 0 wrong · 0 skipped'
  )
  expect(fetchCalls).not.toHaveBeenCalled()
  expect(storage).not.toHaveBeenCalled()
})

it('translates a known input refusal after language switch without changing private JSON', () => {
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PrivateMockPanel onBack={vi.fn()} />
    </LocaleProvider>
  )
  const source = JSON.stringify([{ question: 'private literal', options: ['a'], answerIndex: 0 }])
  const { rerender } = render(view('en'))
  fireEvent.change(screen.getByRole('textbox', { name: /Questions as JSON/ }), {
    target: { value: source }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /I wrote these questions/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Validate and preview' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Question 1: provide four choices')
  rerender(view('hi'))
  expect(screen.getByRole('alert')).toHaveTextContent('प्रश्न 1: चार विकल्प दें')
  expect(screen.getByRole('textbox', { name: /JSON में प्रश्न/ })).toHaveValue(source)
  expect(screen.getByRole('button', { name: 'अभ्यास शुरू करें' })).toBeDisabled()
  rerender(view('en'))
  expect(screen.getByRole('alert')).toHaveTextContent('Question 1: provide four choices')
})
