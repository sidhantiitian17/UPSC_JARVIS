import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { NonGsTimedPanel } from './non-gs-timed-panel'
import { clearNonGsEditor } from './non-gs-paper-draft-cache'
import type { Manifest } from './paper-format-panel'

const PATH = '/mains/non-gs-papers'
const manifest: Manifest = {
  paper: 'qualifying-hindi',
  year: 2025,
  source_locator: 'Private synthetic edition',
  owner_reviewed: true,
  has_within_group_alternatives: false,
  groups: [
    { group_id: 'Q1', section: null, selected: true, parts: [{ part_id: 'whole', marks: 300 }] }
  ]
}
const slot = {
  slot_index: 0,
  group_id: 'Q1',
  part_id: 'whole',
  marks: 300,
  prompt: 'A fictional prompt',
  media_locator: null,
  snapshot_hash: 'b'.repeat(64)
}
const preview = { manifest, preview_digest: 'c'.repeat(64), slots: [slot], preview_only: true }
const paper = {
  id: 'a'.repeat(32),
  revision: 0,
  status: 'timed',
  started_ms: 1800000000000,
  deadline_ms: 1800010800000,
  finished_ms: null,
  finish_kind: null,
  paper: manifest.paper,
  year: manifest.year,
  preview_digest: preview.preview_digest,
  manifest,
  remaining_ms: 10800000,
  slots: [{ ...slot, answer: '', skipped: false }],
  score: null,
  duration_minutes: 180
}
type Request = { method: string; path: string; body?: unknown }
type Response = { status: number; body: unknown }
afterEach(() => {
  cleanup()
  clearNonGsEditor()
  vi.unstubAllGlobals()
})

it('binds exact owner prompt preview and consent to one timed artifact; never scores', async () => {
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.method === 'GET' && req.path === PATH + '/current') return { status: 200, body: null }
    if (req.method === 'GET' && req.path === PATH) return { status: 200, body: [] }
    if (req.path === PATH + '/preview') return { status: 200, body: preview }
    if (req.path === PATH && req.method === 'POST') return { status: 201, body: paper }
    if (req.method === 'PUT')
      return {
        status: 200,
        body: { ...paper, revision: 1, slots: [{ ...slot, answer: 'My draft', skipped: false }] }
      }
    throw Error('unexpected call')
  })
  vi.stubGlobal('jarvis', { api })
  render(<NonGsTimedPanel manifest={manifest} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
  fireEvent.change(await screen.findByLabelText('Prompt Q1 whole'), {
    target: { value: slot.prompt }
  })
  const previewButton = screen.getByRole('button', { name: 'Preview exact non-GS paper' })
  expect(previewButton).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I have the private edition/ }))
  fireEvent.click(previewButton)
  const start = await screen.findByRole('button', { name: 'Start non-GS paper' })
  expect(start).toBeDisabled()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: PATH + '/preview',
    body: {
      manifest,
      prompts: [{ group_id: 'Q1', part_id: 'whole', prompt: slot.prompt, media_locator: null }],
      media_available: true
    }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /Start the continuous 180-minute/ }))
  fireEvent.click(start)
  const editor = await screen.findByLabelText('Non-GS answer draft')
  expect(screen.getByRole('timer', { name: 'Non-GS paper time remaining' })).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: PATH,
    body: {
      manifest,
      prompts: [{ group_id: 'Q1', part_id: 'whole', prompt: slot.prompt, media_locator: null }],
      media_available: true,
      preview_digest: preview.preview_digest,
      confirm: true,
      private_use: true
    }
  })
  fireEvent.change(editor, { target: { value: 'My draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save non-GS answer draft' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith({
      method: 'PUT',
      path: PATH + '/' + paper.id + '/slots/0',
      body: { revision: 0, answer: 'My draft', skipped: false }
    })
  )
  expect(screen.getByText(/No score is calculated/)).toBeVisible()
})

it('keeps stale unsaved answer detached after refresh and remount, blocks overwrite', async () => {
  const newer = {
    ...paper,
    revision: 1,
    slots: [{ ...slot, answer: 'newer saved', skipped: false }]
  }
  let current = paper
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.method === 'PUT') {
      current = newer
      return { status: 409, body: {} }
    }
    if (req.path === PATH + '/current' || req.path === PATH + '/' + paper.id)
      return { status: 200, body: current }
    if (req.path === PATH) return { status: 200, body: [] }
    throw Error('unexpected')
  })
  vi.stubGlobal('jarvis', { api })
  const view = render(<NonGsTimedPanel manifest={null} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
  const editor = await screen.findByLabelText('Non-GS answer draft')
  fireEvent.change(editor, { target: { value: 'private stale text' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save non-GS answer draft' }))
  await screen.findByRole('alert')
  expect(editor).toHaveValue('private stale text')
  view.unmount()
  render(<NonGsTimedPanel manifest={null} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
  expect(await screen.findByLabelText('Older unsaved non-GS text')).toHaveValue(
    'private stale text'
  )
  expect(screen.getByLabelText('Non-GS answer draft')).toHaveValue('newer saved')
  expect(screen.getByLabelText('Non-GS answer draft')).toHaveAttribute('readonly')
  expect(screen.queryByRole('button', { name: 'Save non-GS answer draft' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Discard older unsaved non-GS text' }))
  expect(screen.getByLabelText('Non-GS answer draft')).not.toHaveAttribute('readonly')
})

it.each(['expired', 'recovered'] as const)(
  'does not edit %s paper, explicitly finishes retained answers and deletes only on separate confirmation',
  async (status) => {
    const retained = {
      ...paper,
      status,
      revision: 2,
      remaining_ms: status === 'expired' ? 0 : null,
      slots: [{ ...slot, answer: 'Retained draft', skipped: true }]
    }
    const finished = {
      ...retained,
      status: 'finished',
      revision: 3,
      remaining_ms: null,
      finish_kind: status,
      finished_ms: paper.started_ms + 1
    }
    const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
      if (req.path === PATH + '/current') return { status: 200, body: retained }
      if (req.path === PATH) return { status: 200, body: [] }
      if (req.path === PATH + '/' + paper.id + '/finish') return { status: 200, body: finished }
      if (req.method === 'DELETE') return { status: 204, body: null }
      throw Error('unexpected')
    })
    vi.stubGlobal('jarvis', { api })
    render(<NonGsTimedPanel manifest={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
    const editor = await screen.findByLabelText('Non-GS answer draft')
    expect(editor).toHaveValue('Retained draft')
    expect(editor).toHaveAttribute('readonly')
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Save non-GS answer draft' })
    ).not.toBeInTheDocument()
    const finish = screen.getByRole('button', { name: 'Finish non-GS paper' })
    expect(finish).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /Finish with retained answers only/ }))
    fireEvent.click(finish)
    await screen.findByText(new RegExp('Finished — ' + status + ' artifact'))
    expect(api).toHaveBeenLastCalledWith({
      method: 'POST',
      path: PATH + '/' + paper.id + '/finish',
      body: { revision: 2, confirm: true }
    })
    expect(editor).toHaveValue('Retained draft')
    const remove = screen.getByRole('button', { name: 'Delete non-GS paper' })
    expect(remove).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /Delete this private paper/ }))
    fireEvent.click(remove)
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith({
        method: 'DELETE',
        path: PATH + '/' + paper.id,
        body: { revision: 3, confirm: true }
      })
    )
    await waitFor(() =>
      expect(screen.queryByLabelText('Non-GS answer draft')).not.toBeInTheDocument()
    )
  }
)

it('recovers from a deleted paper on explicit refresh and keeps its unsaved answer detached', async () => {
  let deleted = false
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.path === PATH + '/current') return { status: 200, body: deleted ? null : paper }
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: [] }
    if (req.path === PATH + '/' + paper.id) return { status: 404, body: {} }
    throw Error('unexpected mutation')
  })
  vi.stubGlobal('jarvis', { api })
  render(<NonGsTimedPanel manifest={manifest} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
  const editor = await screen.findByLabelText('Non-GS answer draft')
  fireEvent.change(editor, { target: { value: 'unsaved answer from removed paper' } })
  deleted = true
  fireEvent.click(screen.getByRole('button', { name: 'Refresh non-GS paper and clock' }))
  expect(await screen.findByLabelText('Older unsaved non-GS text')).toHaveValue(
    'unsaved answer from removed paper'
  )
  expect(screen.queryByLabelText('Non-GS answer draft')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Preview exact non-GS paper' })
  ).not.toBeInTheDocument()
  expect(api.mock.calls.map(([req]) => [req.method, req.path])).toEqual([
    ['GET', PATH + '/current'],
    ['GET', PATH],
    ['GET', PATH + '/' + paper.id],
    ['GET', PATH + '/current'],
    ['GET', PATH]
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Discard older unsaved non-GS text' }))
  expect(await screen.findByLabelText('Prompt Q1 whole')).toHaveValue('')
  expect(screen.getByRole('button', { name: 'Preview exact non-GS paper' })).toBeDisabled()
})

it('uses only the two selected Essay whole prompts in owner manifest order and rejects a mismatched preview', async () => {
  const essayManifest: Manifest = {
    ...manifest,
    paper: 'essay',
    groups: [
      { group_id: 'Q9', section: 'B', selected: true, parts: [{ part_id: 'whole', marks: 125 }] },
      { group_id: 'Q1', section: 'A', selected: false, parts: [{ part_id: 'whole', marks: 125 }] },
      { group_id: 'Q2', section: 'A', selected: true, parts: [{ part_id: 'whole', marks: 125 }] }
    ]
  }
  const essaySlots = [
    { ...slot, slot_index: 0, group_id: 'Q9', marks: 125, prompt: 'Private B prompt' },
    { ...slot, slot_index: 1, group_id: 'Q2', marks: 125, prompt: 'Private A prompt' }
  ]
  const essayPreview = { ...preview, manifest: essayManifest, slots: essaySlots }
  let invalid = true
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.path === PATH + '/current') return { status: 200, body: null }
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: [] }
    if (req.path === PATH + '/preview')
      return {
        status: 200,
        body: invalid ? { ...essayPreview, slots: [essaySlots[1], essaySlots[0]] } : essayPreview
      }
    if (req.path === PATH && req.method === 'POST')
      return {
        status: 201,
        body: {
          ...paper,
          paper: 'essay',
          manifest: essayManifest,
          slots: essaySlots.map((s) => ({ ...s, answer: '', skipped: false }))
        }
      }
    throw Error('unexpected')
  })
  vi.stubGlobal('jarvis', { api })
  render(<NonGsTimedPanel manifest={essayManifest} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
  fireEvent.change(await screen.findByLabelText('Prompt Q9 whole'), {
    target: { value: 'Private B prompt' }
  })
  expect(screen.getByLabelText('Selected part to prepare')).toHaveTextContent('Q9 whole')
  expect(screen.getByLabelText('Selected part to prepare')).not.toHaveTextContent('Q1 whole')
  fireEvent.change(screen.getByLabelText('Selected part to prepare'), { target: { value: '1' } })
  fireEvent.change(screen.getByLabelText('Prompt Q2 whole'), {
    target: { value: 'Private A prompt' }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /I have the private edition/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview exact non-GS paper' }))
  await screen.findByRole('alert')
  expect(screen.queryByRole('button', { name: 'Start non-GS paper' })).not.toBeInTheDocument()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: PATH + '/preview',
    body: {
      manifest: essayManifest,
      prompts: essaySlots.map(({ group_id, part_id, prompt, media_locator }) => ({
        group_id,
        part_id,
        prompt,
        media_locator
      })),
      media_available: true
    }
  })
  invalid = false
  fireEvent.click(screen.getByRole('button', { name: 'Reload non-GS saved state' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Preview exact non-GS paper' })).toBeEnabled()
  )
  fireEvent.click(screen.getByRole('button', { name: 'Preview exact non-GS paper' }))
  const start = await screen.findByRole('button', { name: 'Start non-GS paper' })
  expect(start).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /Start the continuous 180-minute/ }))
  fireEvent.click(start)
  await screen.findByLabelText('Non-GS answer draft')
  expect(screen.getByLabelText('Current answer part')).toHaveTextContent('Q9 whole · 125 marks')
  expect(screen.getByLabelText('Current answer part')).toHaveTextContent('Q2 whole · 125 marks')
  expect(screen.getByLabelText('Current answer part')).not.toHaveTextContent('Q1 whole')
})

it('keeps exact preview digest, private prompts and active clock across EN-HI-EN without implicit writes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const privateSlot = { ...slot, media_locator: 'My private printed diagram' }
  const privatePreview = { ...preview, slots: [privateSlot] }
  const active = { ...paper, slots: [{ ...privateSlot, answer: '', skipped: false }] }
  const startBody = {
    manifest,
    prompts: [
      {
        group_id: 'Q1',
        part_id: 'whole',
        prompt: slot.prompt,
        media_locator: privateSlot.media_locator
      }
    ],
    media_available: true
  }
  const api = vi.fn<(req: Request) => Promise<Response>>(async (req) => {
    if (req.path === PATH + '/current') return { status: 200, body: null }
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: [] }
    if (req.path === PATH + '/preview') return { status: 200, body: privatePreview }
    if (req.path === PATH && req.method === 'POST') return { status: 201, body: active }
    if (req.method === 'PUT')
      return {
        status: 200,
        body: {
          ...active,
          revision: 1,
          remaining_ms: 10798000,
          slots: [{ ...privateSlot, answer: 'Exact private draft', skipped: true }]
        }
      }
    throw Error('unexpected call')
  })
  vi.stubGlobal('jarvis', { api })
  const mounted = render(
    <LocaleProvider locale="en">
      <NonGsTimedPanel manifest={manifest} />
    </LocaleProvider>
  )
  try {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open non-GS timed practice' }))
    })
    fireEvent.change(screen.getByLabelText('Prompt Q1 whole'), { target: { value: slot.prompt } })
    fireEvent.change(screen.getByLabelText('Optional media label Q1 whole'), {
      target: { value: privateSlot.media_locator }
    })
    fireEvent.click(screen.getByRole('checkbox', { name: /I have the private edition/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Preview exact non-GS paper' }))
    })
    expect(api).toHaveBeenLastCalledWith({
      method: 'POST',
      path: PATH + '/preview',
      body: startBody
    })
    expect(screen.getByRole('button', { name: 'Start non-GS paper' })).toBeDisabled()
    mounted.rerender(
      <LocaleProvider locale="hi">
        <NonGsTimedPanel manifest={manifest} />
      </LocaleProvider>
    )
    expect(screen.getByLabelText('प्रश्न Q1 whole')).toHaveValue(slot.prompt)
    expect(screen.getByLabelText('वैकल्पिक मीडिया नाम Q1 whole')).toHaveValue(
      privateSlot.media_locator
    )
    expect(screen.getByText(privatePreview.preview_digest)).toBeVisible()
    const start = screen.getByRole('button', { name: 'Non-GS पेपर शुरू करें' })
    expect(start).toBeDisabled()
    expect(api).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByRole('checkbox', { name: /इसी सटीक निजी पूर्वावलोकन/ }))
    await act(async () => {
      fireEvent.click(start)
    })
    expect(api).toHaveBeenLastCalledWith({
      method: 'POST',
      path: PATH,
      body: {
        ...startBody,
        preview_digest: privatePreview.preview_digest,
        confirm: true,
        private_use: true
      }
    })
    expect(screen.getByRole('timer', { name: 'Non-GS पेपर का शेष समय' })).toHaveTextContent(
      '180:00'
    )
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer', { name: 'Non-GS पेपर का शेष समय' })).toHaveTextContent(
      '179:59'
    )
    expect(screen.getByText(slot.prompt)).toBeVisible()
    expect(screen.getByText(/My private printed diagram/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('Non-GS उत्तर का ड्राफ्ट'), {
      target: { value: 'Exact private draft' }
    })
    expect(screen.getByRole('button', { name: 'Non-GS पेपर समाप्त करें' })).toBeDisabled()
    mounted.rerender(
      <LocaleProvider locale="en">
        <NonGsTimedPanel manifest={manifest} />
      </LocaleProvider>
    )
    expect(screen.getByRole('timer', { name: 'Non-GS paper time remaining' })).toHaveTextContent(
      '179:59'
    )
    expect(screen.getByLabelText('Non-GS answer draft')).toHaveValue('Exact private draft')
    expect(api).toHaveBeenCalledTimes(4)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer', { name: 'Non-GS paper time remaining' })).toHaveTextContent(
      '179:58'
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save and mark non-GS part for revisit' }))
    })
    expect(api).toHaveBeenLastCalledWith({
      method: 'PUT',
      path: PATH + '/' + paper.id + '/slots/0',
      body: { revision: 0, answer: 'Exact private draft', skipped: true }
    })
    expect(screen.getByLabelText('Non-GS answer draft')).toHaveValue('Exact private draft')
    expect(api).toHaveBeenCalledTimes(5)
  } finally {
    mounted.unmount()
    vi.useRealTimers()
  }
})
