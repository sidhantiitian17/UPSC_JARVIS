import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { CustomOptionalPreview } from './custom-optional-preview'
const roots = [1, 2].map((i) => {
  const root = 'custom-opt.paper' + i
  return {
    id: root,
    title: 'Synthetic optional ' + i,
    kind: 'paper',
    paper: 'CUSTOM-OPT' + i,
    source: 'owner',
    reviewed: false,
    children: [
      {
        id: root + '.subject',
        title: 'Synthetic subject',
        kind: 'subject',
        source: 'owner',
        reviewed: false,
        children: [
          {
            id: root + '.subject.topic',
            title: 'Synthetic topic',
            kind: 'topic',
            source: 'owner',
            reviewed: false
          }
        ]
      }
    ]
  }
})
const canonical_artifact = JSON.stringify({ version: 1, nodes: roots })
const added = roots.flatMap((root) => {
  const subject = root.children[0],
    topic = subject.children[0]
  return [
    {
      id: root.id,
      title: root.title,
      kind: root.kind,
      paper: root.paper,
      source: 'owner',
      reviewed: false,
      parent_id: null
    },
    {
      id: subject.id,
      title: subject.title,
      kind: subject.kind,
      paper: root.paper,
      source: 'owner',
      reviewed: false,
      parent_id: root.id
    },
    {
      id: topic.id,
      title: topic.title,
      kind: topic.kind,
      paper: root.paper,
      source: 'owner',
      reviewed: false,
      parent_id: subject.id
    }
  ]
})
const preview = {
  status: 'preview-only',
  current_generation: 'a'.repeat(64),
  current_roster_digest: 'b'.repeat(64),
  overlay_digest: 'c'.repeat(64),
  added,
  added_count: 6,
  removed_count: 0,
  unchanged_count: 2,
  canonical_artifact,
  impact: {
    active_nodes: 2,
    active_node_links: 1,
    stored_source_reference_records: 0,
    stored_ca_approval_records: 0,
    stored_topic_schedule_collections: 0,
    stored_ca_practice_bindings: 0
  }
}
type Req = { method: string; path: string; body?: unknown }
function setup(): Mock<(req: Req) => Promise<{ status: number; body: unknown }>> {
  const mock = vi.fn<(req: Req) => Promise<{ status: number; body: unknown }>>(async () => ({
    status: 200,
    body: preview
  }))
  vi.stubGlobal('jarvis', { api: mock })
  render(<CustomOptionalPreview />)
  fireEvent.click(screen.getByRole('button', { name: 'Validate custom optional syllabus' }))
  fireEvent.change(screen.getByLabelText('Document format'), { target: { value: 'json' } })
  fireEvent.change(screen.getByLabelText('Optional syllabus document text'), {
    target: { value: canonical_artifact }
  })
  return mock
}
afterEach(() => vi.unstubAllGlobals())
it('explicitly previews the exact proposed overlay and offers canonical text but no Apply action', async () => {
  const mock = setup()
  expect(mock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Preview validated optional overlay' }))
  await screen.findByText(/6 proposed items/)
  expect(screen.getByLabelText('Copyable canonical JSON preview (not applied)')).toHaveValue(
    canonical_artifact
  )
  expect(screen.queryByRole('button', { name: /apply/i })).not.toBeInTheDocument()
  expect(mock).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/syllabus/custom-optional/preview',
    body: { format: 'json', text: canonical_artifact }
  })
  fireEvent.change(screen.getByLabelText('Optional syllabus document text'), {
    target: { value: '{}' }
  })
  expect(
    screen.queryByLabelText('Copyable canonical JSON preview (not applied)')
  ).not.toBeInTheDocument()
})
it('refuses a mismatched artifact or collision without showing source text', async () => {
  const mock = setup()
  mock.mockResolvedValueOnce({ status: 200, body: { ...preview, canonical_artifact: '{}' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview validated optional overlay' }))
  await screen.findByRole('alert')
  expect(
    screen.queryByLabelText('Copyable canonical JSON preview (not applied)')
  ).not.toBeInTheDocument()
  mock.mockResolvedValueOnce({ status: 409, body: { detail: 'collision' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview validated optional overlay' }))
  await screen.findByText(/namespace is already occupied/)
  expect(
    screen.queryByLabelText('Copyable canonical JSON preview (not applied)')
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Close optional preview' }))
  expect(screen.queryByLabelText('Optional syllabus document text')).not.toBeInTheDocument()
})
it('saves exactly the previewed document and says that it is not in use yet', async () => {
  const mock = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Preview validated optional overlay' }))
  mock.mockResolvedValueOnce({ status: 200, body: { versions: [] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Save this version' }))
  expect(await screen.findByText(/Saved, not in use yet/)).toBeVisible()
  expect(mock).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/syllabus/custom-optional/versions',
    body: {
      format: 'json',
      text: canonical_artifact,
      expected_overlay_digest: preview.overlay_digest
    }
  })
  expect(screen.getByRole('button', { name: 'Save this version' })).toBeDisabled()
})
