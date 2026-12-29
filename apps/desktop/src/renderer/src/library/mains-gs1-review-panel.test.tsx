import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Panel from '../slots/study.bottom.36.mains-ncert-metadata-review'

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  gateRevision: 0,
  privacyRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
const hash = (c: string): string => c.repeat(64)
type TestTotals = { D: number; T: number; R: number; U: number }
type PanelFixture = {
  schema: string
  machine_proposal_count: number
  priority_pool: number
  independent_judgments: number
  counts: Record<number, TestTotals>
  total: TestTotals
  rows: Array<{
    year: number
    question_id: number
    rank: number
    paragraph: string
    [key: string]: unknown
  }>
  [key: string]: unknown
}
const fixture = (): PanelFixture => ({
  schema: 'gsi-english-ncert-bounded-semantic-sample-v1',
  scope: 'Invented receipt',
  machine_proposal_count: 4,
  machine_roster_sha256: hash('a'),
  priority_pool: 4,
  independent_judgments: 4,
  labels: { D: 'Partial', T: 'Context', R: 'Reject', U: 'Unresolved' },
  counts: {
    2020: { D: 1, T: 0, R: 0, U: 0 },
    2021: { D: 0, T: 1, R: 0, U: 0 },
    2025: { D: 0, T: 0, R: 1, U: 0 },
    2026: { D: 0, T: 0, R: 0, U: 1 }
  },
  total: { D: 1, T: 1, R: 1, U: 1 },
  warnings: 'Invented warning',
  review_only: true,
  owner_reviewed: false,
  owner_verified: false,
  importable: false,
  rows: [2020, 2021, 2025, 2026].map((year, i) => ({
    year,
    question_id: i + 1,
    slot: hash(String(i + 1)),
    ocr_sha256: hash(String(i + 1)),
    source_sha256: hash(String(i + 1)),
    crop_rgb_sha256: hash(String(i + 1)),
    rank: 1,
    edition: 'ncert-class06-en-fixture',
    page: 2,
    paragraph: hash('b'),
    index_sha256: hash('c'),
    pdf_sha256: hash('d'),
    text_sha256: hash('e'),
    lexical_priority: 0.2,
    label: ['D', 'T', 'R', 'U'][i],
    reason: 'Invented untrusted reason must not render',
    review_only: true,
    owner_reviewed: false,
    owner_verified: false,
    importable: false,
    no_join: true
  }))
})
const api = vi.fn()
beforeEach(() => {
  Object.assign(gate, {
    annotationsLocked: false,
    privacyPending: false,
    privacyUncertain: false,
    gateRevision: 0,
    privacyRevision: 0
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  api.mockClear()
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})
async function load(data: unknown): Promise<void> {
  const file = new File([JSON.stringify(data)], 'invented-review.json', {
    type: 'application/json'
  })
  await userEvent.upload(screen.getByLabelText('Choose private Mains review JSON'), file)
}
it('displays all review labels for explicit local file selection without API calls or raw text', async () => {
  render(<Panel />)
  expect(api).not.toHaveBeenCalled()
  await load(fixture())
  expect(await screen.findByText('4 metadata rows in this receipt')).toBeVisible()
  expect(screen.getByText('GS-I 2020 Q1')).toBeVisible()
  expect(screen.getByText('Partial direct support — not verified')).toBeVisible()
  expect(screen.getByText('Topic context — not direct support')).toBeVisible()
  expect(screen.getByText('Rejected candidate')).toBeVisible()
  expect(screen.getByText('Unresolved — held')).toBeVisible()
  expect(screen.queryByText('Invented untrusted reason must not render')).toBeNull()
  expect(
    screen.queryByRole('button', { name: /save|open.*reader|highlight|verify|import/i })
  ).toBeNull()
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Clear metadata' }))
  expect(screen.queryByText('GS-I 2020 Q1')).toBeNull()
})
it('invalid metadata clears earlier receipt and fails closed', async () => {
  render(<Panel />)
  await load(fixture())
  expect(await screen.findByText('GS-I 2020 Q1')).toBeVisible()
  await load({ ...fixture(), owner_verified: true })
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or unsupported')
  expect(screen.queryByText('GS-I 2020 Q1')).toBeNull()
  expect(api).not.toHaveBeenCalled()
})
it('clears review data on gate and privacy changes, and does not restore it automatically', async () => {
  const view = render(<Panel />)
  await load(fixture())
  expect(await screen.findByText('GS-I 2020 Q1')).toBeVisible()
  gate.privacyPending = true
  view.rerender(<Panel />)
  expect(screen.queryByText('GS-I 2020 Q1')).toBeNull()
  gate.privacyPending = false
  gate.privacyRevision++
  view.rerender(<Panel />)
  expect(screen.getByLabelText('Choose private Mains review JSON')).toBeVisible()
  expect(screen.queryByText('GS-I 2020 Q1')).toBeNull()
  expect(api).not.toHaveBeenCalled()
})
it('ignores a stale file read after clear', async () => {
  const payload = JSON.stringify(fixture())
  let deliver = (): void => {
    throw Error('No pending read')
  }
  const spy = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (
    this: FileReader
  ) {
    const callback = this.onload
    deliver = () => {
      Object.defineProperty(this, 'result', { value: new TextEncoder().encode(payload).buffer })
      callback?.call(this, new ProgressEvent('load') as ProgressEvent<FileReader>)
    }
  })
  try {
    render(<Panel />)
    const file = new File([payload], 'invented-review.json', { type: 'application/json' })
    fireEvent.change(screen.getByLabelText('Choose private Mains review JSON'), {
      target: { files: [file] }
    })
    await screen.findByText('Reading local metadata…')
    await userEvent.click(screen.getByRole('button', { name: 'Clear metadata' }))
    deliver()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.queryByText('GS-I 2020 Q1')).toBeNull()
    expect(api).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }
})
it('paginates bounded receipt rows without a network or app action', async () => {
  const data = fixture()
  data.rows = data.rows.flatMap((row) =>
    Array.from({ length: 6 }, (_, i) => ({
      ...row,
      rank: i + 1,
      paragraph: (i + 1).toString().repeat(64)
    }))
  )
  data.machine_proposal_count = 24
  data.priority_pool = 24
  data.independent_judgments = 24
  data.counts = {
    2020: { D: 6, T: 0, R: 0, U: 0 },
    2021: { D: 0, T: 6, R: 0, U: 0 },
    2025: { D: 0, T: 0, R: 6, U: 0 },
    2026: { D: 0, T: 0, R: 0, U: 6 }
  }
  data.total = { D: 6, T: 6, R: 6, U: 6 }
  render(<Panel />)
  await load(data)
  expect(await screen.findByText('24 metadata rows in this receipt')).toBeVisible()
  expect(screen.getAllByRole('listitem')).toHaveLength(20)
  await userEvent.click(screen.getByRole('button', { name: 'Next metadata' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByRole('button', { name: 'Next metadata' })).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
})
it('rejects malformed byte encoding before parsing', async () => {
  render(<Panel />)
  await userEvent.upload(
    screen.getByLabelText('Choose private Mains review JSON'),
    new File([new Uint8Array([0xff])], 'invented-review.json', { type: 'application/json' })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or unsupported')
  expect(api).not.toHaveBeenCalled()
})
