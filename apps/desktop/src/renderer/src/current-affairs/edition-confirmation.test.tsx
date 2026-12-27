import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import type { components } from '@jarvis/shared'
import { EditionConfirmation, type EditionTag, type Headline } from './edition-confirmation'

const headline: Headline = {
  source_id: 'fixture',
  source_name: 'Fixture news',
  url: 'https://example.invalid/1',
  title: 'Saved headline',
  published_at: '2026-12-23T12:00:00+00:00',
  provenance: 'owner_supplied_snapshot'
}
const tag: EditionTag = { node_id: 'gs1.theme', title: 'Fixture microtheme' }
const ref = { source_id: headline.source_id, url: headline.url, node_id: tag.node_id }
const revision = 'a'.repeat(64)
const token = 'b'.repeat(64)
const digest = 'c'.repeat(64)
const future = (): string => new Date(Date.now() + 300000).toISOString()
const preview = (): components['schemas']['EditionPreviewOut'] => ({
  proposal_token: token,
  preview_digest: digest,
  expires_at: future(),
  headline,
  node_path: [
    { node_id: 'gs1', title: 'Paper', kind: 'paper' },
    { node_id: tag.node_id, title: tag.title, kind: 'microtheme' }
  ],
  ontology_generation: 'd'.repeat(64),
  roster_sha256: 'e'.repeat(64),
  lineage_sha256: 'f'.repeat(64),
  approval_revision: revision
})
const confirmed = {
  status: 'owner_reconfirmed_current_loaded_edition',
  edition_verified: true,
  reason: 'confirmed',
  approval_revision: '1'.repeat(64),
  confirmed_at: '2026-12-24T12:00:00+00:00'
} as const
const pending = {
  status: 'pending_reconfirmation',
  edition_verified: false,
  reason: 'approval_missing_or_stale',
  approval_revision: '2'.repeat(64),
  confirmed_at: null
} as const
type FixtureRequest = { path: string; body?: unknown; method: string }
type FixtureResponse = {
  status: number
  body:
    | components['schemas']['EditionPreviewOut']
    | components['schemas']['EditionStatus']
    | { detail: string }
}
type FixtureApi = (request: FixtureRequest) => Promise<FixtureResponse>
function setup(value = tag): { api: Mock<FixtureApi>; onRefresh: Mock<() => void> } {
  const api = vi.fn<FixtureApi>(async (request) => ({
    status: 200,
    body: request.path.endsWith('/preview')
      ? preview()
      : request.path.endsWith('/revoke')
        ? pending
        : confirmed
  }))
  vi.stubGlobal('jarvis', { api })
  const onRefresh = vi.fn<() => void>()
  render(<EditionConfirmation headline={headline} tag={value} onRefresh={onRefresh} />)
  return { api, onRefresh }
}
afterEach(() => vi.unstubAllGlobals())
it('labels a live headline without attributing it to an owner snapshot', async () => {
  const live = { ...headline, provenance: 'publisher_feed' as const }
  vi.stubGlobal('jarvis', {
    api: async () => ({ status: 200, body: { ...preview(), headline: live } })
  })
  render(<EditionConfirmation headline={live} tag={tag} onRefresh={vi.fn()} />)
  await openPreview()
  expect(screen.getByText(/· Live feed/)).toBeVisible()
})
async function openPreview(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: `Preview current edition for ${tag.title}` }))
  await screen.findByRole('heading', { name: 'Review the current loaded local edition' })
}
it('legacy link is pending; exact preview displays source and path, only explicit review confirms', async () => {
  const { api, onRefresh } = setup()
  expect(api).not.toHaveBeenCalled()
  expect(screen.getByText(/Pending edition reconfirmation/)).toBeVisible()
  await openPreview()
  expect(screen.getByText(headline.url)).toBeVisible()
  expect(screen.getByText(/Paper \(paper; gs1\)/)).toBeVisible()
  expect(screen.getByText('d'.repeat(64))).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm current edition' })).toBeDisabled()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/current-affairs/edition/preview',
    body: ref
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this exact saved source/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm current edition' }))
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/edition/confirm',
    body: { ...ref, proposal_token: token, preview_digest: digest, confirm: true }
  })
})
it('a changed source snapshot cannot be confirmed and invalidates current view', async () => {
  const { api, onRefresh } = setup()
  api.mockResolvedValueOnce({
    status: 200,
    body: { ...preview(), headline: { ...headline, title: 'Changed headline' } }
  })
  fireEvent.click(screen.getByRole('button', { name: `Preview current edition for ${tag.title}` }))
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(screen.queryByRole('button', { name: 'Confirm current edition' })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
it('a stale approval clears the receipt and forces reload without automatic retries', async () => {
  const { api, onRefresh } = setup()
  await openPreview()
  api.mockResolvedValueOnce({ status: 409, body: { detail: 'changed' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this exact saved source/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm current edition' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/Refresh the study brief/)
  expect(screen.queryByRole('button', { name: 'Confirm current edition' })).not.toBeInTheDocument()
  expect(onRefresh).toHaveBeenCalledOnce()
  expect(api).toHaveBeenCalledTimes(2)
})
it('revoke uses separate explicit consent and loaded approval revision CAS', async () => {
  const { api, onRefresh } = setup({ ...tag, edition: confirmed })
  expect(screen.getByText(/Owner reconfirmed the current loaded local edition/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: `Review revocation for ${tag.title}` }))
  expect(screen.getByRole('button', { name: 'Revoke edition confirmation' })).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm revocation/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Revoke edition confirmation' }))
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/current-affairs/edition/revoke',
    body: { ...ref, expected_approval_revision: confirmed.approval_revision, confirm: true }
  })
  expect(
    screen.queryByText(/Owner reconfirmed the current loaded local edition/)
  ).not.toBeInTheDocument()
})
it('candidate response after unmount cannot confirm or refresh a different selected headline', async () => {
  let finish: (value: { status: number; body: unknown }) => void = () => undefined
  const api = vi.fn(
    () =>
      new Promise((r) => {
        finish = r
      })
  )
  vi.stubGlobal('jarvis', { api })
  const onRefresh = vi.fn()
  const { unmount } = render(
    <EditionConfirmation headline={headline} tag={tag} onRefresh={onRefresh} />
  )
  fireEvent.click(screen.getByRole('button', { name: `Preview current edition for ${tag.title}` }))
  unmount()
  await act(async () => finish({ status: 200, body: preview() }))
  expect(onRefresh).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledTimes(1)
})

it('optional transport receipt fields missing cannot authorize a verified edition or revocation', () => {
  const { api } = setup({
    ...tag,
    edition: {
      status: 'owner_reconfirmed_current_loaded_edition',
      edition_verified: true,
      reason: 'confirmed'
    }
  })
  expect(screen.getByText(/Pending edition reconfirmation/)).toBeVisible()
  expect(
    screen.queryByText(/Owner reconfirmed the current loaded local edition/)
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Review revocation/ })).not.toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
})

it('preserves the exact source/path/token and explicit confirmation across EN–HI–EN', async () => {
  const exact = preview()
  const api = vi.fn<FixtureApi>(async (request) => ({
    status: 200,
    body: request.path.endsWith('/preview') ? exact : confirmed
  }))
  vi.stubGlobal('jarvis', { api })
  const onRefresh = vi.fn()
  const panel = <EditionConfirmation headline={headline} tag={tag} onRefresh={onRefresh} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await openPreview()
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(
    screen.getByRole('region', { name: 'Fixture microtheme का सटीक संस्करण पूर्वावलोकन' })
  ).toBeVisible()
  expect(screen.getByText(headline.url)).toBeVisible()
  expect(screen.getByText('Paper (paper; gs1)')).toBeVisible()
  expect(screen.getByText(exact.expires_at)).toBeVisible()
  expect(screen.getByText(exact.ontology_generation)).toBeVisible()
  expect(screen.getByText(exact.roster_sha256)).toBeVisible()
  expect(screen.getByText(exact.lineage_sha256)).toBeVisible()
  expect(screen.getByRole('button', { name: 'वर्तमान संस्करण की पुष्टि करें' })).toBeDisabled()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/current-affairs/edition/preview',
    body: ref
  })
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैंने इस सटीक सहेजे गए स्रोत और स्थानीय ऑण्टोलॉजी पथ की समीक्षा की है।'
    })
  )
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('checkbox', { name: /I reviewed this exact saved source/ })).toBeChecked()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm current edition' }))
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/edition/confirm',
    body: { ...ref, proposal_token: token, preview_digest: digest, confirm: true }
  })
})
it('switches language during revocation without changing the loaded approval revision or requiring extra calls', async () => {
  const api = vi.fn<FixtureApi>(async () => ({ status: 200, body: pending }))
  vi.stubGlobal('jarvis', { api })
  const onRefresh = vi.fn()
  const panel = (
    <EditionConfirmation
      headline={headline}
      tag={{ ...tag, edition: confirmed }}
      onRefresh={onRefresh}
    />
  )
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Review revocation for Fixture microtheme' }))
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  const revoke = screen.getByRole('button', { name: 'संस्करण की पुष्टि रद्द करें' })
  expect(revoke).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैं इस सहेजी गई संस्करण रसीद को रद्द करने की पुष्टि करता हूँ।'
    })
  )
  fireEvent.click(revoke)
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/current-affairs/edition/revoke',
    body: { ...ref, expected_approval_revision: confirmed.approval_revision, confirm: true }
  })
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(
    screen.queryByText(/Owner reconfirmed the current loaded local edition/)
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
