import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { FORECAST_PREVIEW_MESSAGES } from '../i18n/screens/forecast-preview'
import { ForecastPreviewPanel } from './forecast-preview-panel'
import { FORECAST_PAPER_IDS, type ForecastPreview } from './preview-types'

const preview: ForecastPreview = {
  scope: { id: 'mains:optional1', subject: 'Synthetic optional' },
  targetYear: 2027,
  cutoff: '2027-01-01',
  coverage: [
    { kind: 'pyq', status: 'partial', examined: 18, expected: 30 },
    { kind: 'ncert', status: 'audited', examined: 2, expected: 2 },
    { kind: 'currentAffairs', status: 'unprocessed', examined: 0, expected: null }
  ],
  leads: {
    status: 'candidate',
    topics: [
      {
        id: 'synthetic-topic',
        title: 'Synthetic topic lead',
        signals: ['recurrence', 'staticLink'],
        evidence: [
          {
            id: 'example-before', kind: 'ncert', title: 'Synthetic reference',
            locator: 'p. 1', sourceVersion: 'fixture-v1', availableOn: '2026-12-31'
          },
          {
            id: 'example-cutoff', kind: 'pyq', title: 'Same-day reference',
            locator: 'item 1', sourceVersion: 'fixture-v1', availableOn: '2027-01-01'
          },
          {
            id: 'example-future', kind: 'pyq', title: 'Future reference',
            locator: 'item 2', sourceVersion: 'fixture-v1', availableOn: '2027-01-02'
          },
          {
            id: 'example-missing', kind: 'currentAffairs', title: 'Unprocessed reference',
            locator: '2026 issue', sourceVersion: 'fixture-v1', availableOn: '2026-12-30'
          }
        ]
      }
    ]
  },
  backtest: {
    status: 'evaluated',
    k: 3,
    folds: [{
      year: 2025,
      referenceCount: 5,
      forecast: { matched: 2, returned: 3 },
      frequency: { matched: 1, returned: 3 },
      recency: { matched: 0, returned: 2 }
    }],
    skipped: [{ year: 2026, reason: 'sourceGap' }]
  },
  paper: {
    paperId: 'mains_optional_i',
    subject: 'Synthetic optional',
    durationMinutes: 180,
    blueprint: 'fixture',
    sections: [{
      id: 'synthetic-section',
      title: 'Synthetic section',
      present: 4,
      attempt: 2,
      available: 1,
      marksPerQuestion: 15,
      wordLimit: 250,
      items: [{ id: 'synthetic-item', stem: 'Synthetic generated prompt' }]
    }],
    variety: { status: 'historyChecked', excludedFamilies: 3 }
  }
}

it('distinguishes gaps and dated source evidence without rendering future odds', () => {
  render(<ForecastPreviewPanel preview={preview} />)

  expect(screen.getByRole('heading', { name: '2027 UPSC forecast preview' })).toBeVisible()
  expect(screen.getByText('Incomplete · 18 of 30 examined')).toBeVisible()
  expect(screen.getByText('Unprocessed · 0 examined; total unknown')).toBeVisible()
  expect(screen.getByText('Unknown')).toBeVisible()
  expect(screen.getByText(/no validated probability/i)).toBeVisible()
  const topic = screen.getByRole('region', { name: 'Topics to investigate' })
  expect(within(topic).getByText('NCERT: Synthetic reference, p. 1')).toBeInTheDocument()
  expect(within(topic).queryByText(/same-day reference|future reference|unprocessed reference/i))
    .not.toBeInTheDocument()
  expect(within(topic).queryByText('Historical recurrence')).not.toBeInTheDocument()
  expect(within(topic).queryByText(/\d+%/)).not.toBeInTheDocument()
})

it('shows held-out denominators and abstentions separately from forecasts', () => {
  render(<ForecastPreviewPanel preview={preview} />)
  const log = screen.getByRole('region', { name: 'Historical rolling holdout' })
  expect(within(log).getByRole('table', { name: 'Top 3 themes per method' })).toBeVisible()
  expect(within(log).getByRole('columnheader', { name: 'Frequency baseline' })).toBeVisible()
  expect(within(log).getByRole('columnheader', { name: 'Recency baseline' })).toBeVisible()
  expect(within(log).getByText('2 of 3 returned')).toBeVisible()
  expect(within(log).getByText('0 of 2 returned')).toBeVisible()
  expect(within(log).getByText('2026: Source coverage is insufficient for this result.')).toBeVisible()
})

it('shows optional sections and shortages without exposing scoring or sending anything', () => {
  const api = vi.fn()
  const fetch = vi.spyOn(globalThis, 'fetch')
  const bridge = window as unknown as { jarvis?: { api: typeof api } }
  const previous = bridge.jarvis
  bridge.jarvis = { api }

  try {
    render(<ForecastPreviewPanel preview={preview} />)
    const paper = screen.getByRole('region', { name: 'Generated practice paper preview' })
    expect(screen.getByText('Mains optional paper I: Synthetic optional')).toBeVisible()
    expect(within(paper).getByText(/not an official PYQ.*scoring is disabled/i)).toBeVisible()
    expect(within(paper).getByText(/example blueprint only/i)).toBeVisible()
    expect(within(paper).getByText('Blueprint duration: 180 min')).toBeVisible()
    expect(within(paper).getByText('1 of 4 slots filled; attempt 2 when complete')).toBeVisible()
    expect(within(paper).getByText(/3 practice slots short/i)).toBeVisible()
    expect(within(paper).getByText(/3 previously seen question families excluded/i)).toBeVisible()
    expect(within(paper).getByText('Generated, unreviewed')).toBeInTheDocument()
    expect(within(paper).queryByRole('button')).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    if (previous) bridge.jarvis = previous
    else delete bridge.jarvis
    fetch.mockRestore()
  }
})

it('fails closed for malformed cutoff and mismatched blueprint IDs', () => {
  render(<ForecastPreviewPanel preview={{ ...preview, cutoff: '2027-02-30', scope: { id: 'prelims:gs1' } }} />)
  const topic = screen.getByRole('region', { name: 'Topics to investigate' })
  expect(within(topic).getByText('Source coverage is insufficient for this result.')).toBeVisible()
  expect(screen.queryByText('Synthetic topic lead')).not.toBeInTheDocument()
  expect(screen.getByText('No compatible practice paper preview for this scope.')).toBeVisible()
  expect(screen.queryByText('Synthetic generated prompt')).not.toBeInTheDocument()
})

it('maps all eleven paper scopes explicitly and localizes interface labels without changing source text', () => {
  expect(Object.keys(FORECAST_PAPER_IDS)).toHaveLength(11)
  expect(FORECAST_PAPER_IDS['prelims:gs1']).toBe('prelims_gs1')
  expect(FORECAST_PAPER_IDS['mains:language']).toBe('mains_qualifying_language')
  expect(FORECAST_PAPER_IDS['mains:optional2']).toBe('mains_optional_ii')
  expect(Object.keys(FORECAST_PREVIEW_MESSAGES.hi).sort()).toEqual(Object.keys(FORECAST_PREVIEW_MESSAGES.en).sort())
  render(
    <LocaleProvider locale="hi">
      <ForecastPreviewPanel preview={preview} />
    </LocaleProvider>
  )
  expect(screen.getByRole('heading', { name: '2027 UPSC पूर्वानुमान की झलक' })).toBeVisible()
  expect(screen.getByText('मुख्य परीक्षा वैकल्पिक प्रश्नपत्र I: Synthetic optional')).toBeVisible()
  expect(screen.getByText('Synthetic topic lead')).toBeVisible()
  expect(screen.getByText(/अंकन बंद है/)).toBeVisible()
})

it('does not present future folds or an optional paper for a different subject', () => {
  const first = preview.backtest.status === 'evaluated' ? preview.backtest.folds[0] : null
  if (!first) throw new Error('Expected one synthetic fold')
  render(
    <ForecastPreviewPanel preview={{
      ...preview,
      scope: { id: 'mains:optional1', subject: 'Another synthetic optional' },
      backtest: { status: 'evaluated', k: 3, folds: [{ ...first, year: 2027 }], skipped: [] }
    }} />
  )
  expect(screen.getByText(/1 folds withheld/i)).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.getByText('No compatible practice paper preview for this scope.')).toBeVisible()
})
