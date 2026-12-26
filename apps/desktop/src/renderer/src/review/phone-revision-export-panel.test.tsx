import { LocaleProvider } from '../i18n/locale-context'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PhoneRevisionExportPanel } from './phone-revision-export-panel'
import { createHash, webcrypto } from 'node:crypto'
const card = { card_id: 1, revision: 'a'.repeat(64) }
const item = { ...card, label: 'Fictional question', due: '2000-01-01T00:00:00+00:00' }
const inventory = {
  format: 'anki-tsv',
  scanned: 2,
  skipped_unexposed: 1,
  skipped_unsafe: 0,
  omitted_eligible_queue: 0,
  items: [item]
}
const row = {
  ...card,
  note_id: 'jarvis-' + 'd'.repeat(64),
  front: 'Fictional question\n1. A\n2. B',
  back: 'B',
  source: 'Local source-linked recall',
  due: item.due
}
const file =
  '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n' +
  '"' +
  row.note_id +
  '"\t"Fictional question\n1. A\n2. B"\t"B"\t"' +
  row.due +
  '"\t"Local source-linked recall"\n'
const file_sha256 = createHash('sha256').update(file).digest('hex')
const preview = {
  format: 'anki-tsv',
  preview_digest: createHash('sha256')
    .update(JSON.stringify(['anki-tsv', [card], file_sha256]))
    .digest('hex'),
  file_sha256,
  byte_count: Buffer.byteLength(file),
  rows: [row]
}
afterEach(() => vi.unstubAllGlobals())
it('requires explicit selection and exact reviewed private preview before native save', async () => {
  const api = vi.fn(async (req: { path: string }) =>
    req.path.endsWith('/eligible')
      ? { status: 200, body: inventory }
      : { status: 200, body: preview }
  )
  const exportPhoneRevision = vi.fn(async () => ({ kind: 'stale' }))
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('jarvis', { api, exportPhoneRevision })
  render(<PhoneRevisionExportPanel />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open phone revision export' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /Fictional question/ }))
  const button = screen.getByRole('button', { name: 'Preview selected phone cards' })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /confirm my private use/ }))
  fireEvent.click(button)
  await screen.findByText('Answer: B')
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/review/phone-export/preview',
    body: { cards: [card], private_use: true }
  })
  const save = screen.getByRole('button', { name: 'Save private revision TSV' })
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed this exact private TSV/ }))
  fireEvent.click(save)
  await waitFor(() =>
    expect(exportPhoneRevision).toHaveBeenCalledExactlyOnceWith({
      cards: [card],
      preview_digest: preview.preview_digest
    })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(/Selected cards changed/)
  expect(
    screen.queryByRole('button', { name: 'Save private revision TSV' })
  ).not.toBeInTheDocument()
})

it('saves the same reviewed cards as an Anki deck', async () => {
  const api = vi.fn(async (req: { path: string }) =>
    req.path.endsWith('/eligible')
      ? { status: 200, body: inventory }
      : { status: 200, body: preview }
  )
  const save = vi.fn(async () => ({ kind: 'saved', path: 'C:\\Study\\deck.apkg' }))
  const exportPhoneRevision = vi.fn()
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('jarvis', { api, exportPhoneRevision, ext: { 'phone-pack': { save } } })
  render(<PhoneRevisionExportPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open phone revision export' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /Fictional question/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: /confirm my private use/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview selected phone cards' }))
  const deck = await screen.findByRole('button', { name: 'Save Anki deck' })
  expect(deck).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed this exact private TSV/ }))
  fireEvent.click(deck)
  expect(
    await screen.findByText('Saved private Anki deck: C:\\Study\\deck.apkg')
  ).toBeInTheDocument()
  expect(save).toHaveBeenCalledExactlyOnceWith({
    cards: [card],
    preview_digest: preview.preview_digest
  })
  expect(exportPhoneRevision).not.toHaveBeenCalled()
})

it('switches locale during exact preview without exporting or altering the approved bytes', async () => {
  const api = vi.fn(async (req: { path: string }) =>
    req.path.endsWith('/eligible')
      ? { status: 200, body: inventory }
      : { status: 200, body: preview }
  )
  const exportPhoneRevision = vi.fn(async () => ({ kind: 'cancelled' }))
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('jarvis', { api, exportPhoneRevision })
  const panel = <PhoneRevisionExportPanel />
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Open phone revision export' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /Fictional question/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: /confirm my private use/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview selected phone cards' }))
  await screen.findByText('Answer: B')
  const count = api.mock.calls.length
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByText('उत्तर: B')).toBeInTheDocument()
  expect(screen.getByText(new RegExp(file_sha256))).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'निजी रिवीजन TSV सहेजें' })).toBeDisabled()
  expect(exportPhoneRevision).not.toHaveBeenCalled()
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(api).toHaveBeenCalledTimes(count)
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed this exact private TSV/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Save private revision TSV' }))
  await waitFor(() =>
    expect(exportPhoneRevision).toHaveBeenCalledExactlyOnceWith({
      cards: [card],
      preview_digest: preview.preview_digest
    })
  )
})
