import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { LocaleProvider } from '../i18n/locale-context'
import { api } from '../api/client'
import { StudyLinks } from './study-links'

const requestReader = vi.hoisted(() => vi.fn())
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader }) }))
vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
afterEach(() => vi.resetAllMocks())
const sourceId = 'synthetic'
const url = 'https://example.invalid/news'
const ref = { source_id: sourceId, url }
const target = {
  kind: 'chunk',
  target_id: '7',
  title: 'Original PDF title',
  document_id: 3,
  page: 4,
  excerpt: 'Original indexed excerpt',
  matched_terms: ['Original', 'अंश']
}
const passage = {
  quote: 'Exact original passage — मूल अंश',
  document_title: 'Original PDF title',
  page: 4,
  char_start: 1,
  char_end: 29,
  document_sha256: 'a'.repeat(64),
  truncated: true
}
it('preserves exact selected links, quote and owner requests across EN–HI–EN', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ saved: [], suggestions: [target], match_basis: 'headline' })
    .mockResolvedValueOnce({ saved: [target], suggestions: [], match_basis: 'headline' })
    .mockResolvedValueOnce({ status: 'verified', passage })
    .mockResolvedValueOnce({ saved: [], suggestions: [], match_basis: 'query' })
  const changed = vi.fn()
  const panel = (
    <MemoryRouter>
      <StudyLinks sourceId={sourceId} url={url} onLinksChanged={changed} />
    </MemoryRouter>
  )
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Find local study links' }))
  expect(await screen.findByText('Original indexed excerpt')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Search your local study material'), {
    target: { value: 'Raw query' }
  })
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('region', { name: 'स्थानीय अध्ययन लिंक' })).toBeVisible()
  expect(screen.getByLabelText('अपनी स्थानीय अध्ययन सामग्री खोजें')).toHaveValue('Raw query')
  expect(screen.getByText('Original indexed excerpt')).toBeVisible()
  expect(screen.getByText('मिलते हुए शब्द: Original, अंश')).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/current-affairs/related', ref)
  fireEvent.click(screen.getByRole('button', { name: 'स्थानीय अंश लिंक करें' }))
  expect(await screen.findByText('आपके द्वारा सहेजा गया')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('PUT', '/current-affairs/related/link', {
    ...ref,
    kind: 'chunk',
    target_id: '7',
    confirm: true
  })
  fireEvent.click(screen.getByRole('button', { name: 'चुना हुआ लिंक किया अंश सत्यापित करें' }))
  expect(await screen.findByText(passage.quote)).toBeVisible()
  expect(screen.getByText(passage.document_sha256)).toBeVisible()
  expect(screen.getByText('सत्यापित अंश के केवल पहले 480 अक्षर दिखाए गए हैं।')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/related/verify-passage', {
    ...ref,
    target_id: '7'
  })
  fireEvent.click(screen.getByRole('button', { name: 'स्थानीय पृष्ठ 4 खोलें' }))
  expect(requestReader).toHaveBeenCalledExactlyOnceWith({ documentId: 3, page: 4 })
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText(passage.quote)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }))
  expect(
    await screen.findByText('No new matches. Try another local search or add study material.')
  ).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('DELETE', '/current-affairs/related/link', {
    ...ref,
    kind: 'chunk',
    target_id: '7',
    confirm: true
  })
  expect(changed).toHaveBeenCalledTimes(2)
  expect(screen.queryByText(passage.quote)).not.toBeInTheDocument()
})
it('preserves static evidence counters, raw syllabus title and no inferred coverage across locales', async () => {
  const node = {
    kind: 'node',
    target_id: 'topic',
    title: 'Original microtheme',
    matched_terms: [],
    static_evidence: {
      verified_pages: 0,
      verified_sessions: 0,
      direct_recorded_sessions: 2,
      percent: null,
      target_pages: 5
    }
  }
  vi.mocked(api).mockResolvedValueOnce({ saved: [node], suggestions: [], match_basis: 'headline' })
  const panel = (
    <MemoryRouter>
      <StudyLinks sourceId={sourceId} url={url} />
    </MemoryRouter>
  )
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Find local study links' }))
  expect(await screen.findByText('Original microtheme')).toBeVisible()
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByText('स्थिर अध्ययन प्रमाण')).toBeVisible()
  expect(screen.getByText(/0 सत्यापित-समतुल्य पृष्ठ/)).toBeVisible()
  expect(screen.getByText(/2 सीधे टैग किए गए दर्ज सत्र/)).toBeVisible()
  expect(screen.getByText(/5 निर्धारित लक्ष्य पृष्ठ/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'पाठ्यक्रम खोलें' })).toHaveAttribute('href', '/syllabus')
  expect(screen.getByText('Original microtheme')).toBeVisible()
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText(/No verified static evidence yet/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
