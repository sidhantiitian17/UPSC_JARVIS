import { createHash } from 'node:crypto'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { BookletShelf } from './booklet-shelf'

vi.mock('./booklet-viewer', () => ({
  default: () => <div aria-label="Synthetic canvas viewer" />
}))

afterEach(() => vi.unstubAllGlobals())

it('checks a selected private local file and invalidates on edition change', async () => {
  const user = userEvent.setup()
  const digest = vi.fn(
    async (_algorithm: string, bytes: ArrayBuffer) =>
      Uint8Array.from(createHash('sha256').update(new Uint8Array(bytes)).digest()).buffer
  )
  vi.stubGlobal('crypto', { subtle: { digest } })
  render(
    <BookletShelf
      editions={[
        {
          id: 'fixture',
          label: 'Fictional edition',
          digest: createHash('sha256').update('%PDF-1.4\nfictional').digest('hex')
        },
        { id: 'second', label: 'Other edition', digest: '11'.repeat(32) }
      ]}
      onBack={() => undefined}
    />
  )
  const chooser = screen.getByLabelText('Local booklet PDF')
  expect(chooser).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Open checked original' })).toBeNull()
  await user.click(screen.getByRole('checkbox'))
  await user.upload(
    chooser,
    new File(['%PDF-1.4\nfictional'], 'fixture.pdf', { type: 'application/pdf' })
  )
  await waitFor(() =>
    expect(screen.getByText('Exact edition match. No scoring available.')).toBeVisible()
  )
  expect(digest).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText('Synthetic canvas viewer')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Open checked original' }))
  expect(await screen.findByLabelText('Synthetic canvas viewer')).toBeVisible()
  await user.selectOptions(screen.getByLabelText('Paper edition'), 'second')
  expect(screen.queryByText('Exact edition match. No scoring available.')).not.toBeInTheDocument()
  expect(chooser).toBeDisabled()
  expect(screen.queryByLabelText('Synthetic canvas viewer')).toBeNull()
  await user.click(screen.getByRole('checkbox'))
  await user.upload(
    chooser,
    new File(['%PDF-1.4\nfictional'], 'fixture.pdf', { type: 'application/pdf' })
  )
  await waitFor(() => expect(screen.getByText('Refused: edition digest differs.')).toBeVisible())
  expect(screen.queryByRole('button', { name: 'Open checked original' })).toBeNull()
})

it.each(['revoke', 'edition', 'unmount', 'replace'])(
  'aborts active local reading on %s',
  async (action) => {
    const user = userEvent.setup()
    const read = vi
      .spyOn(FileReader.prototype, 'readAsArrayBuffer')
      .mockImplementation(() => undefined)
    const abort = vi.spyOn(FileReader.prototype, 'abort').mockImplementation(() => undefined)
    try {
      const view = render(<BookletShelf onBack={() => undefined} />)
      await user.click(screen.getByRole('checkbox'))
      const chooser = screen.getByLabelText('Local booklet PDF')
      const file = new File(['%PDF-1.4\nfictional'], 'fixture.pdf', { type: 'application/pdf' })
      await user.upload(chooser, file)
      expect(read).toHaveBeenCalledTimes(1)
      if (action === 'revoke') await user.click(screen.getByRole('checkbox'))
      if (action === 'edition')
        await user.selectOptions(screen.getByLabelText('Paper edition'), 'cs16')
      if (action === 'unmount') view.unmount()
      if (action === 'replace') await user.upload(chooser, file)
      expect(abort).toHaveBeenCalledTimes(1)
    } finally {
      read.mockRestore()
      abort.mockRestore()
    }
  }
)

it('does not publish a digest that settles after authorization is revoked', async () => {
  const user = userEvent.setup()
  let settle: (bytes: ArrayBuffer) => void = () => undefined
  const digest = vi.fn(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        settle = resolve
      })
  )
  vi.stubGlobal('crypto', { subtle: { digest } })
  render(
    <BookletShelf
      editions={[{ id: 'synthetic', label: 'Synthetic', digest: '00'.repeat(32) }]}
      onBack={() => undefined}
    />
  )
  await user.click(screen.getByRole('checkbox'))
  await user.upload(
    screen.getByLabelText('Local booklet PDF'),
    new File(['%PDF-1.4\nfictional'], 'fixture.pdf', { type: 'application/pdf' })
  )
  await waitFor(() => expect(digest).toHaveBeenCalledTimes(1))
  await user.click(screen.getByRole('checkbox'))
  settle(new Uint8Array(32).buffer)
  expect(screen.getByRole('status')).toHaveTextContent('No local file checked.')
})

it('switches EN-HI-EN without repeating digest or granting local file authorization', async () => {
  const user = userEvent.setup()
  const bytes = '%PDF-1.4\nfictional'
  const pin = createHash('sha256').update(bytes).digest('hex')
  const digest = vi.fn(
    async (_algorithm: string, data: ArrayBuffer) =>
      Uint8Array.from(createHash('sha256').update(new Uint8Array(data)).digest()).buffer
  )
  vi.stubGlobal('crypto', { subtle: { digest } })
  const editions = [{ id: 'fixture', label: 'Fictional edition', digest: pin }]
  const onBack = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BookletShelf editions={editions} onBack={onBack} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  rerender(view('hi'))
  const file = screen.getByLabelText('स्थानीय प्रश्नपत्र PDF')
  expect(file).toBeDisabled()
  expect(screen.getByRole('option', { name: 'Fictional edition' })).toBeVisible()
  expect(screen.getByText(new RegExp(pin))).toBeVisible()
  await user.click(screen.getByRole('checkbox'))
  await user.upload(file, new File([bytes], 'fixture.pdf', { type: 'application/pdf' }))
  expect(await screen.findByText('सटीक संस्करण मिला। स्कोर उपलब्ध नहीं है।')).toBeVisible()
  expect(digest).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  expect(screen.getByText('Exact edition match. No scoring available.')).toBeVisible()
  expect(digest).toHaveBeenCalledTimes(1)
  rerender(view('hi'))
  await user.click(screen.getByRole('button', { name: 'जाँचा हुआ मूल प्रश्नपत्र खोलें' }))
  expect(await screen.findByLabelText('Synthetic canvas viewer')).toBeVisible()
  await user.click(screen.getByRole('checkbox'))
  expect(screen.queryByLabelText('Synthetic canvas viewer')).toBeNull()
  expect(screen.getByLabelText('स्थानीय प्रश्नपत्र PDF')).toBeDisabled()
})
