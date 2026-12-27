import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { api } from '../api/client'
import {
  StructuredSummary,
  StructuredRevisionUse,
  TrackerPassagePicker
} from './tracker-structured'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const sourceId = 'fictional'
const url = 'https://example.invalid/fixture'
const quote = 'Exact fixture excerpt — मूल अंश।'
const receipt = 'a'.repeat(64)
const passage = {
  document_id: 2,
  chunk_id: 7,
  page: 3,
  ordinal: 0,
  char_start: 1,
  char_end: quote.length + 1,
  quote,
  book_sha256: 'b'.repeat(64),
  source_digest: 'c'.repeat(64)
}
const link = { kind: 'chunk', target_id: '7', title: 'Fixture PDF', page: 3 }
const structured = {
  name: 'Fictional report',
  edition: 'Edition X',
  year: 2026,
  reporting_body: null,
  rank: 0,
  value: '1.2500',
  units: 'points'
}
it('does not fetch, attach or reverify a source on EN–HI–EN, only explicit checked receipt', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ saved: [link], suggestions: [{ ...link, target_id: '8' }] })
    .mockResolvedValueOnce({ status: 'verified', passage, receipt })
  const onAttach = vi.fn(),
    onBusy = vi.fn()
  const picker = (
    <TrackerPassagePicker
      sourceId={sourceId}
      url={url}
      disabled={false}
      onAttach={onAttach}
      onBusy={onBusy}
    />
  )
  const { rerender } = render(<LocaleProvider locale="en">{picker}</LocaleProvider>)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Find saved linked passages' }))
  fireEvent.change(await screen.findByLabelText('Linked local passage'), { target: { value: '7' } })
  rerender(<LocaleProvider locale="hi">{picker}</LocaleProvider>)
  expect(screen.getByLabelText('लिंक किया गया स्थानीय अंश')).toHaveValue('7')
  expect(screen.getByRole('option', { name: 'Fixture PDF · पृष्ठ 3' })).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/current-affairs/related', {
    source_id: sourceId,
    url
  })
  expect(onAttach).not.toHaveBeenCalledWith({ target_id: '7', receipt })
  fireEvent.click(screen.getByRole('button', { name: 'सटीक ट्रैकर अंश का पूर्वावलोकन करें' }))
  expect(await screen.findByText(quote)).toBeVisible()
  expect(screen.getByText(`PDF SHA-256 ${passage.book_sha256}`)).toBeVisible()
  expect(screen.getByText(`सटीक अंश डाइजेस्ट ${passage.source_digest}`)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/tracker/passage/preview', {
    source_id: sourceId,
    url,
    target_id: '7'
  })
  const confirm = screen.getByRole('checkbox', {
    name: 'सहेजते समय यह सटीक जाँचा हुआ अंश संलग्न करें'
  })
  expect(confirm).not.toBeChecked()
  expect(onAttach).not.toHaveBeenCalledWith({ target_id: '7', receipt })
  fireEvent.click(confirm)
  expect(onAttach).toHaveBeenLastCalledWith({ target_id: '7', receipt })
  rerender(<LocaleProvider locale="en">{picker}</LocaleProvider>)
  expect(
    screen.getByRole('checkbox', { name: 'Attach this exact checked passage on save' })
  ).toBeChecked()
  expect(screen.getByText(quote)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})

it('requires explicit recheck, keeps exact owner details and quote, no locale-driven request or scoring', async () => {
  vi.mocked(api).mockResolvedValueOnce({ status: 'verified', passage, receipt, structured })
  const item = {
    source_id: sourceId,
    url,
    record_id: 'd'.repeat(32),
    revision: 1,
    structured,
    passage_ref: { target_id: '7', receipt }
  }
  const panel = (
    <>
      <StructuredSummary value={structured} showRank />
      <StructuredRevisionUse item={item} disabled={false} />
    </>
  )
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Recheck saved tracker passage' })).toBeDisabled()
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByText('अज्ञात')).toBeVisible()
  expect(screen.getByText('Fictional report')).toBeVisible()
  expect(screen.getByText('1.2500 points')).toBeVisible()
  expect(screen.getByText('0')).toBeVisible()
  expect(api).not.toHaveBeenCalled()
  const button = screen.getByRole('button', { name: 'सहेजा गया ट्रैकर अंश फिर जाँचें' })
  expect(button).toBeDisabled()
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैं अपनी स्थानीय पुनरावृत्ति के लिए यह सहेजा गया स्रोत फिर जाँचना चाहता हूँ।'
    })
  )
  fireEvent.click(button)
  expect(await screen.findByText(quote)).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith('POST', '/current-affairs/tracker/structured/use', {
    source_id: sourceId,
    url,
    record_id: item.record_id,
    revision: 1,
    receipt,
    confirm: true
  })
  expect(
    screen.getByText(
      'इस स्पष्ट पुनरावृत्ति अनुरोध के लिए जाँचा गया। कोई ग्रेड या कवरेज दर्ज नहीं हुई।'
    )
  ).toBeVisible()
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText('Unknown')).toBeVisible()
  expect(screen.getByText(quote)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
