import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { TrackerPanel } from './tracker-panel'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const path = '/current-affairs/tracker'
const item = {
  source_id: 'synthetic-source',
  source_name: 'Fixture publisher',
  title: 'Synthetic Index headline',
  url: 'https://example.invalid/index',
  published_at: '2026-12-24T10:00:00+00:00',
  provenance: 'owner_supplied_snapshot',
  record_id: 'a'.repeat(32),
  revision: 2,
  category: 'index',
  note: 'Original note',
  review_on: '2027-01-01',
  due: true,
  classification: 'owner-labelled',
  structured: {
    name: 'Index XYZ',
    edition: 'Edition II',
    year: 2026,
    reporting_body: null,
    rank: 2,
    value: '1.2500',
    units: 'points'
  },
  passage_ref: { target_id: '7', receipt: 'b'.repeat(64) }
}
it('switches EN–HI–EN with exact tracker category/filter/search/sort, record revision and note save/delete', async () => {
  const note = 'My edited note — मूल पाठ'
  const saved = { ...item, note, revision: 3 }
  vi.mocked(api)
    .mockResolvedValueOnce({ items: [item] })
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce(null)
  const panel = <TrackerPanel entries={[]} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(
    await screen.findByRole('table', { name: 'Scheme, index and report tracker table' })
  ).toBeVisible()
  fireEvent.change(screen.getByLabelText('Filter tracker category'), { target: { value: 'index' } })
  fireEvent.change(screen.getByLabelText('Search tracker'), { target: { value: 'Index XYZ' } })
  fireEvent.change(screen.getByLabelText('Sort tracker'), { target: { value: 'rank_asc' } })
  fireEvent.click(screen.getByRole('button', { name: 'Edit tracker' }))
  fireEvent.change(screen.getByLabelText('Tracker note (optional)'), { target: { value: note } })
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(
    screen.getByRole('table', { name: 'योजना, सूचकांक और रिपोर्ट ट्रैकर तालिका' })
  ).toBeVisible()
  expect(screen.getByLabelText('ट्रैकर श्रेणी फ़िल्टर')).toHaveValue('index')
  expect(screen.getByLabelText('ट्रैकर में खोजें')).toHaveValue('Index XYZ')
  expect(screen.getByLabelText('ट्रैकर क्रम')).toHaveValue('rank_asc')
  expect(screen.getByLabelText('मेरी श्रेणी')).toHaveValue('index')
  expect(screen.getByLabelText('ट्रैकर नोट (वैकल्पिक)')).toHaveValue(note)
  expect(screen.getAllByRole('option', { name: 'सूचकांक' })).toHaveLength(2)
  expect(screen.getByRole('link', { name: 'Synthetic Index headline' })).toHaveAttribute(
    'href',
    item.url
  )
  expect(screen.getByText('1.2500 points')).toBeVisible()
  expect(screen.getByText('मालिक की श्रेणी: सूचकांक')).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', path)
  fireEvent.click(screen.getByRole('button', { name: 'ट्रैकर प्रविष्टि सहेजें' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith('PUT', path, {
      source_id: item.source_id,
      url: item.url,
      category: 'index',
      note,
      review_on: item.review_on,
      record_id: item.record_id,
      revision: item.revision,
      confirm: true
    })
  )
  expect(
    await within(
      screen.getByRole('table', { name: 'योजना, सूचकांक और रिपोर्ट ट्रैकर तालिका' })
    ).findByText(note)
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'ट्रैकर से हटाएँ' }))
  expect(api).toHaveBeenCalledTimes(2)
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Remove tracker and note' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Remove tracker and note' }))
  await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument())
  expect(api).toHaveBeenLastCalledWith('DELETE', path, {
    source_id: item.source_id,
    url: item.url,
    record_id: item.record_id,
    revision: saved.revision,
    confirm: true
  })
})
