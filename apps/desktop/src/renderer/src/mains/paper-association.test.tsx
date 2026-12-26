import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PaperAssociation } from './paper-association'
import type { ArchiveSlot } from './mains-archive-index'

const gate = vi.hoisted(() => ({ requestReader: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => {
  vi.unstubAllGlobals()
  gate.requestReader.mockClear()
})

const slot: ArchiveSlot = {
  year: 2016,
  slot: 'english-b',
  choice: '',
  label: 'Paper B',
  state: 'historical-locator',
  source: {
    year: 2016,
    slot: 'english-b',
    choice: '',
    title: 'Synthetic metadata',
    url: 'https://www.upsc.gov.in/fixture.pdf',
    digest: null
  }
}
const paper = { year: slot.year, slot: slot.slot, choice: slot.choice }
const initial = {
  ...paper,
  revision: 'a'.repeat(64),
  status: 'unbound',
  document_id: null,
  document_sha256: null
}
const preview = {
  ...paper,
  revision: initial.revision,
  status: 'owner-unverified',
  document_id: 1,
  document_sha256: 'b'.repeat(64)
}
const saved = { ...preview, revision: 'c'.repeat(64), status: 'pending-check' }
const base = '/mains/archive/association'
it('requires owner selection and exact checked confirmation, rechecks saved bytes before ordinary Library handoff', async () => {
  const api = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    if (path === '/library/documents')
      return { status: 200, body: [{ id: 1, title: 'Synthetic local PDF' }] }
    if (path === base + '/status') return { status: 200, body: initial }
    if (path === base + '/preview') return { status: 200, body: preview }
    if (path === base && method === 'PUT') return { status: 200, body: saved }
    if (path === base + '/recheck')
      return { status: 200, body: { ...saved, status: 'owner-unverified' } }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  render(<PaperAssociation slot={slot} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Manage saved Library association' }))
  await screen.findByRole('option', { name: 'Synthetic local PDF' })
  fireEvent.change(screen.getByLabelText('Already imported Library PDF'), {
    target: { value: '1' }
  })
  const check = screen.getByRole('button', { name: 'Preview exact paper association' })
  expect(check).toBeDisabled()
  fireEvent.click(
    screen.getByLabelText(
      'I may use this selected PDF privately and associate it with this exact paper.'
    )
  )
  fireEvent.click(check)
  const save = await screen.findByRole('button', { name: 'Save local paper association' })
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Save this exact paper-to-Library association.'))
  fireEvent.click(save)
  await screen.findByText(/Saved local paper association. Recheck/)
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: base,
    body: {
      ...paper,
      document_id: 1,
      document_sha256: preview.document_sha256,
      expected_revision: initial.revision,
      confirmed: true
    }
  })
  expect(
    screen.queryByRole('button', { name: 'Open ordinary Library reader' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck saved Library PDF' }))
  const read = await screen.findByRole('button', { name: 'Open ordinary Library reader' })
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: base + '/recheck',
    body: { ...paper, expected_revision: saved.revision, confirmed: true }
  })
  expect(gate.requestReader).not.toHaveBeenCalled()
  fireEvent.click(read)
  await waitFor(() =>
    expect(gate.requestReader).toHaveBeenCalledExactlyOnceWith({ documentId: 1, page: 1 })
  )
  expect(screen.getByText(/historical edition unverified/i)).toBeVisible()
})

it('switches association consent and exact preview between languages without resending or mutating', async () => {
  const api = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    if (path === '/library/documents')
      return { status: 200, body: [{ id: 1, title: 'Synthetic local PDF' }] }
    if (path === base + '/status') return { status: 200, body: initial }
    if (path === base + '/preview') return { status: 200, body: preview }
    if (path === base && method === 'PUT') return { status: 200, body: saved }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  const mounted = render(
    <LocaleProvider locale="en">
      <PaperAssociation slot={slot} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Manage saved Library association' }))
  await screen.findByRole('option', { name: 'Synthetic local PDF' })
  fireEvent.change(screen.getByLabelText('Already imported Library PDF'), {
    target: { value: '1' }
  })
  expect(screen.getByRole('button', { name: 'Preview exact paper association' })).toBeDisabled()
  const count = api.mock.calls.length
  mounted.rerender(
    <LocaleProvider locale="hi">
      <PaperAssociation slot={slot} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('Library में पहले से आयातित PDF')).toHaveValue('1')
  expect(screen.getByRole('option', { name: 'Synthetic local PDF' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'पेपर का सटीक संबंध देखें' })).toBeDisabled()
  expect(api.mock.calls).toHaveLength(count)
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मुझे इस PDF के निजी उपयोग और इसी पेपर से जोड़ने की अनुमति है।'
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'पेपर का सटीक संबंध देखें' }))
  const save = await screen.findByRole('button', { name: 'स्थानीय पेपर संबंध सहेजें' })
  expect(save).toBeDisabled()
  expect(screen.getByText(preview.document_sha256)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: base + '/preview',
    body: { ...paper, document_id: 1 }
  })
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'इस सटीक पेपर और Library का संबंध सहेजें।' })
  )
  expect(save).toBeEnabled()
  mounted.rerender(
    <LocaleProvider locale="en">
      <PaperAssociation slot={slot} />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'Save local paper association' })).toBeEnabled()
  expect(api.mock.calls.filter(([req]) => req.method === 'PUT')).toHaveLength(0)
})
