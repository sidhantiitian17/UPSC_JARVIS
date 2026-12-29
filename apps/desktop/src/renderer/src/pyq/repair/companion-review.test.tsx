import { useEffect } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RepairPanel } from './repair-panel'

const gate = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../../gate/gate-host', () => ({ useGate: () => gate }))

const preview = vi.hoisted(() => ({ failedPage: 0 }))
vi.mock('../booklet-viewer', () => ({
  default: function Preview({
    initialPage,
    onPageRendered
  }: {
    initialPage: number
    onPageRendered?: (page: number) => void
  }) {
    const failed = initialPage === preview.failedPage
    useEffect(() => {
      if (!failed) onPageRendered?.(initialPage)
    }, [failed, initialPage, onPageRendered])
    return failed ? <p>Could not render page</p> : <p>Saved source page {initialPage}</p>
  }
}))

const item = {
  id: 'gs24:en:001',
  booklet_id: 'gs24',
  language: 'en',
  number: 1,
  edition_sha: 'a'.repeat(64),
  report_sha: 'b'.repeat(64),
  revision: 'c'.repeat(64),
  comparison_state: 'pending',
  comparison: null,
  edition_current: true,
  candidate: {
    number: 1,
    status: 'draft',
    reasons: [],
    source: [
      { page: 1, column: 1 },
      { page: 2, column: 1 }
    ],
    stem: 'Which fictional sample?',
    options: { a: 'Copper', b: 'Silver', c: 'Tin', d: 'Zinc' }
  }
} as const
const counts = { pending: 2, compared: 0, deferred: 0, needs_correction: 0 }
type Request = { method: string; path: string; body?: Record<string, unknown> }
function serve(answer: (r: Request) => unknown): Request[] {
  const calls: Request[] = []
  const handler = async (r: Request): Promise<object> => {
    calls.push(r)
    const found = answer(r)
    return found instanceof Error
      ? { status: 409, body: { detail: found.message } }
      : { status: 200, body: found }
  }
  Object.assign(window, { jarvis: { api: vi.fn(handler) } })
  return calls
}
afterEach(() => {
  vi.restoreAllMocks()
  preview.failedPage = 0
  gate.privacyRevision = 0
  gate.privacyPending = false
  gate.privacyUncertain = false
})
const oldQueue = { counts: { compare: 0, failed: 0, minor: 0 }, question: null, booklet: null }

describe('Bilingual and multipage Repair Queue', () => {
  it('uses the existing Repair Queue entry point and compares every cited page only after owner consent', async () => {
    const user = userEvent.setup()
    const calls = serve(({ method, path }) => {
      if (path.includes('/repair-queue')) return oldQueue
      if (path.endsWith('/file')) return { base64: btoa('%PDF-') }
      if (method === 'PUT') return item
      return { counts, item }
    })
    render(<RepairPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Bilingual / multi-page review' }))
    expect(await screen.findByText('English · gs24 · Q001')).toBeVisible()
    expect(screen.getByText(/Page 1, column 1/)).toBeVisible()
    expect(screen.getByText(/Page 2, column 1/)).toBeVisible()
    const save = screen.getByRole('button', { name: 'Save manual comparison' })
    expect(save).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Open saved booklet' }))
    expect(await screen.findByText('Saved source page 1')).toBeVisible()
    expect(screen.getByRole('checkbox', { name: /I manually compared/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'View page 2' }))
    expect(await screen.findByText('Saved source page 2')).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: /I manually compared/ }))
    expect(save).toBeEnabled()
    await user.click(save)
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      expected_revision: item.revision,
      edition_sha: item.edition_sha,
      decision: 'compared',
      owner_confirmed: true,
      stem: 'Which fictional sample?',
      options: ['Copper', 'Silver', 'Tin', 'Zinc'],
      source: [
        { page: 1, column: 1 },
        { page: 2, column: 1 }
      ],
      note: ''
    })
    expect(calls.some((c) => c.path.includes('/verify') || c.path.includes('/answer-keys'))).toBe(
      false
    )
  })

  it('preserves a missing Hindi slot as unresolved and records correction-needed separately', async () => {
    const user = userEvent.setup()
    const missing = {
      ...item,
      id: 'gs24:hi:003',
      number: 3,
      language: 'hi',
      candidate: {
        number: 3,
        status: 'missing',
        reasons: ['no_printed_question_anchor'],
        source: [],
        stem: '',
        options: {}
      }
    }
    const calls = serve(({ method, path }) => {
      if (path.includes('/repair-queue')) return oldQueue
      if (method === 'PUT') return missing
      return { counts, item: path.includes('language=hi') ? missing : item }
    })
    render(<RepairPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Bilingual / multi-page review' }))
    await user.click(await screen.findByRole('button', { name: 'Hindi' }))
    expect(await screen.findByText('Hindi · gs24 · Q003')).toBeVisible()
    expect(screen.getByText(/No exact source page/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Save manual comparison' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Needs correction' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      expected_revision: item.revision,
      edition_sha: item.edition_sha,
      decision: 'needs_correction',
      owner_confirmed: true,
      note: ''
    })
  })

  it('keeps stale decisions in hold on a CAS refusal and exposes a reload', async () => {
    const user = userEvent.setup()
    serve(({ method, path }) => {
      if (path.includes('/repair-queue')) return oldQueue
      if (method === 'PUT') return new Error('Your comparison changed; reload.')
      return { counts, item }
    })
    render(<RepairPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Bilingual / multi-page review' }))
    await user.click(await screen.findByRole('button', { name: 'Defer' }))
    expect(await screen.findByText('Your comparison changed; reload.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reload queue' })).toBeVisible()
    expect(screen.getByText('English · gs24 · Q001')).toBeVisible()
  })
  it('removes private candidate text and open source when privacy becomes pending', async () => {
    const user = userEvent.setup()
    serve(({ path }) => {
      if (path.includes('/repair-queue')) return oldQueue
      if (path.endsWith('/file')) return { base64: btoa('%PDF-') }
      return { counts, item }
    })
    const { rerender } = render(<RepairPanel onBack={() => undefined} />)
    await user.click(screen.getByRole('button', { name: 'Bilingual / multi-page review' }))
    expect(await screen.findByDisplayValue('Which fictional sample?')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Open saved booklet' }))
    expect(await screen.findByText('Saved source page 1')).toBeVisible()
    gate.privacyPending = true
    rerender(<RepairPanel onBack={() => undefined} />)
    expect(screen.queryByDisplayValue('Which fictional sample?')).not.toBeInTheDocument()
    expect(screen.queryByText('Saved source page 1')).not.toBeInTheDocument()
    expect(screen.getByText(/Private candidates cleared/)).toBeVisible()
  })
})

it('requires successful cited renders and revokes comparison on a failed reopen', async () => {
  const user = userEvent.setup()
  let refuse = false
  const calls = serve(({ path }) => {
    if (path.includes('/repair-queue')) return oldQueue
    if (path.endsWith('/file'))
      return refuse ? new Error('Edition unavailable') : { base64: btoa('%PDF-') }
    return { counts, item }
  })
  render(<RepairPanel onBack={() => undefined} />)
  await user.click(screen.getByRole('button', { name: 'Bilingual / multi-page review' }))
  const open = await screen.findByRole('button', { name: 'Open saved booklet' })
  await user.click(open)
  await screen.findByText('Saved source page 1')
  preview.failedPage = 2
  await user.click(screen.getByRole('button', { name: 'View page 2' }))
  await screen.findByText('Could not render page')
  const box = screen.getByRole('checkbox', { name: /I manually compared/ })
  expect(box).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Defer' })).toBeEnabled()
  preview.failedPage = 0
  await user.click(screen.getByRole('button', { name: 'View page 1' }))
  await user.click(screen.getByRole('button', { name: 'View page 2' }))
  await waitFor(() => expect(box).toBeEnabled())
  await user.click(box)
  refuse = true
  await user.click(open)
  await screen.findByText('Edition unavailable')
  expect(box).toBeDisabled()
  expect(box).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Save manual comparison' })).toBeDisabled()
  expect(calls.some((c) => c.method === 'PUT')).toBe(false)
})
