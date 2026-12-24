import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SociologyGroundedPanel } from './sociology-grounded-panel'

const privacy = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => privacy }))
const theory = {
  node_id: 'soc1.a',
  title: 'Owner theory',
  paper: 'I',
  kind: 'thinker',
  reviewed: false
}
const context = {
  node_id: 'soc2.a',
  title: 'Owner context',
  paper: 'II',
  kind: 'microtheme',
  reviewed: false
}
const source = {
  quote: 'Private synthetic quote',
  page: 1,
  document_id: 2,
  chunk_id: 1,
  book_sha256: 'a'.repeat(64),
  source_digest: 'b'.repeat(64),
  node_revision: 'c'.repeat(64),
  mapping_revision: 'd'.repeat(64)
}
const reviewed = {
  paper: 'I',
  receipt: 'e'.repeat(64),
  sources: [
    { ...theory, role: 'theory', source },
    { ...context, role: 'indian-context', source: { ...source, page: 2, chunk_id: 2 } }
  ]
}
afterEach(() => {
  vi.unstubAllGlobals()
  privacy.privacyRevision = 0
  privacy.privacyPending = false
  privacy.privacyUncertain = false
})

async function choose(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Load mapped Sociology topics' }))
  fireEvent.change(await screen.findByLabelText('Theory / thinker'), {
    target: { value: 'soc1.a' }
  })
  fireEvent.change(screen.getByLabelText('Indian context (Paper II)'), {
    target: { value: 'soc2.a' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Verify selected local passages' }))
  fireEvent.change(await screen.findByLabelText('Your short own note'), {
    target: { value: 'My own analysis' }
  })
  expect(screen.getByRole('button', { name: 'Recheck sources and append own note' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this own note/ }))
}
it('loads only explicitly and appends note only after exact recheck', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { nodes: [theory, context] } })
    .mockResolvedValueOnce({ status: 200, body: reviewed })
    .mockResolvedValueOnce({
      status: 200,
      body: { status: 'owner-note-only', append_text: 'My own analysis' }
    })
  vi.stubGlobal('jarvis', { api })
  const onAppend = vi.fn()
  render(
    <SociologyGroundedPanel
      paper="I"
      draft="Original"
      disabled={false}
      remaining={500}
      onAppend={onAppend}
    />
  )
  expect(api).not.toHaveBeenCalled()
  await choose()
  expect(onAppend).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck sources and append own note' }))
  expect(
    await screen.findByText(
      /Current source editions rechecked\. Your own note was appended; its claims were not verified\./
    )
  ).toBeInTheDocument()
  expect(onAppend).toHaveBeenCalledWith('My own analysis', 'Original')
  expect(onAppend).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({
      path: '/mains/sociology/grounded/append-check',
      body: expect.objectContaining({
        receipt: reviewed.receipt,
        note: 'My own analysis',
        confirmed: true
      })
    })
  )
})
it('same-length draft edit during append check discards returned note', async () => {
  let finish!: (value: object) => void
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { nodes: [theory, context] } })
    .mockResolvedValueOnce({ status: 200, body: reviewed })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
  vi.stubGlobal('jarvis', { api })
  const onAppend = vi.fn()
  const { rerender } = render(
    <SociologyGroundedPanel
      paper="I"
      draft="Original"
      disabled={false}
      remaining={500}
      onAppend={onAppend}
    />
  )
  await choose()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck sources and append own note' }))
  rerender(
    <SociologyGroundedPanel
      paper="I"
      draft="Modified"
      disabled={false}
      remaining={500}
      onAppend={onAppend}
    />
  )
  await act(async () =>
    finish({ status: 200, body: { status: 'owner-note-only', append_text: 'My own analysis' } })
  )
  expect(onAppend).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Recheck sources and append own note' })).toBeDisabled()
})

it('draft ABA invalidates in-flight append, old confirmation and detached button', async () => {
  let finish!: (value: object) => void
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { nodes: [theory, context] } })
    .mockResolvedValueOnce({ status: 200, body: reviewed })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
  vi.stubGlobal('jarvis', { api })
  const onAppend = vi.fn()
  const props = {
    paper: 'I' as const,
    draft: 'Original',
    disabled: false,
    remaining: 500,
    onAppend
  }
  const { rerender } = render(<SociologyGroundedPanel {...props} />)
  await choose()
  const old = screen.getByRole('button', { name: 'Recheck sources and append own note' })
  fireEvent.click(old)
  rerender(<SociologyGroundedPanel {...props} draft="Modified" />)
  rerender(<SociologyGroundedPanel {...props} />)
  await act(async () =>
    finish({ status: 200, body: { status: 'owner-note-only', append_text: 'My own analysis' } })
  )
  expect(onAppend).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Recheck sources and append own note' })).toBeDisabled()
  fireEvent.click(old)
  expect(api).toHaveBeenCalledTimes(3)
})

it('privacy pending hides private sources immediately and retires old append after same-epoch recovery', async () => {
  let finish!: (value: object) => void
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { nodes: [theory, context] } })
    .mockResolvedValueOnce({ status: 200, body: reviewed })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
  vi.stubGlobal('jarvis', { api })
  const onAppend = vi.fn()
  const props = {
    paper: 'I' as const,
    draft: 'Original',
    disabled: false,
    remaining: 500,
    onAppend
  }
  const { rerender } = render(<SociologyGroundedPanel {...props} />)
  await choose()
  expect(screen.getAllByText(source.quote)).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Recheck sources and append own note' }))
  privacy.privacyPending = true
  rerender(<SociologyGroundedPanel {...props} />)
  expect(screen.queryByText(source.quote)).not.toBeInTheDocument()
  privacy.privacyPending = false
  rerender(<SociologyGroundedPanel {...props} />)
  await act(async () =>
    finish({ status: 200, body: { status: 'owner-note-only', append_text: 'My own analysis' } })
  )
  expect(screen.queryByText(source.quote)).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Recheck sources and append own note' })
  ).not.toBeInTheDocument()
  expect(onAppend).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledTimes(3)
})
