import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api, listDocuments } from '../api/client'
import { SyllabusSourcePanel } from './syllabus-source-panel'

vi.mock('../api/client', () => ({ api: vi.fn(), listDocuments: vi.fn(), listChunks: vi.fn() }))
const { requestReader } = vi.hoisted(() => ({ requestReader: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: () => ({ requestReader }) }))

it('shows the official historical notice and never invents a local page', async () => {
  vi.mocked(api).mockResolvedValue({ status: 'page-not-verified', source: null })
  vi.mocked(listDocuments).mockResolvedValue([])
  render(
    <SyllabusSourcePanel
      tree={[
        {
          id: 'fixture',
          title: 'Synthetic topic',
          parent_id: null,
          kind: 'topic',
          paper: null,
          reviewed: false,
          source: 'draft',
          target_pages: null,
          children: []
        }
      ]}
    />
  )
  expect(api).not.toHaveBeenCalled()
  expect(screen.getByRole('link', { name: /UPSC CSE 2026 notice/ })).toHaveAttribute(
    'href',
    'https://upsc.gov.in/uploads/2026/05/Civil-Services-Preliminary-Examination-2026-Notice-E.pdf'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Map exact syllabus passage' }))
  fireEvent.change(screen.getByLabelText('Syllabus node'), { target: { value: 'fixture' } })
  expect(await screen.findByText('Page not verified')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Open verified local page' })).not.toBeInTheDocument()
})

it('passes the exact owner-mapped citation through the ReaderRequest rather than only page number', async () => {
  requestReader.mockClear()
  const mapping_revision = 'f'.repeat(64)
  const passage = {
    document_id: 3,
    chunk_id: 4,
    page: 12,
    ordinal: 1,
    char_start: 5,
    char_end: 8,
    quote: 'abc',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64),
    node_revision: 'c'.repeat(64),
    mapping_revision
  }
  vi.mocked(api).mockImplementation(async (_method, path) =>
    path === '/library/compare/recheck'
      ? passage
      : {
          status: 'owner-mapped',
          source: passage,
          mapping_revision
        }
  )
  vi.mocked(listDocuments).mockResolvedValue([])
  render(
    <SyllabusSourcePanel
      tree={[
        {
          id: 'fixture',
          title: 'Synthetic topic',
          parent_id: null,
          kind: 'topic',
          paper: null,
          reviewed: false,
          source: 'draft',
          target_pages: null,
          children: []
        }
      ]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Map exact syllabus passage' }))
  fireEvent.change(screen.getByLabelText('Syllabus node'), { target: { value: 'fixture' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Open verified local page' }))
  await waitFor(() =>
    expect(requestReader).toHaveBeenCalledWith({
      documentId: 3,
      page: 12,
      citation: {
        ...passage,
        syllabus_reference: {
          node_id: 'fixture',
          node_revision: passage.node_revision,
          mapping_revision
        }
      }
    })
  )
})

it('requires owner confirmation and the exact invalid mapping revision to clear only that node', async () => {
  const revision = 'a'.repeat(64)
  let removed = false
  vi.mocked(api).mockClear()
  vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'DELETE') {
      removed = true
      return undefined
    }
    return {
      status: 'page-not-verified',
      source: null,
      mapping_revision: removed ? 'b'.repeat(64) : revision,
      invalid_mapping: !removed
    }
  })
  vi.mocked(listDocuments).mockResolvedValue([])
  render(
    <SyllabusSourcePanel
      tree={[
        {
          id: 'fixture',
          title: 'Synthetic topic',
          parent_id: null,
          kind: 'topic',
          paper: null,
          reviewed: false,
          source: 'draft',
          target_pages: null,
          children: []
        }
      ]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Map exact syllabus passage' }))
  fireEvent.change(screen.getByLabelText('Syllabus node'), { target: { value: 'fixture' } })
  const clear = await screen.findByRole('button', { name: 'Clear invalid mapping' })
  expect(clear).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Open verified local page' })).not.toBeInTheDocument()
  expect(removed).toBe(false)
  fireEvent.click(screen.getByLabelText('I confirm removal of only this invalid syllabus mapping.'))
  fireEvent.click(clear)
  await waitFor(() => expect(clear).not.toBeInTheDocument())
  expect(api).toHaveBeenCalledWith('DELETE', '/syllabus/source-reference/fixture', {
    expected_mapping_revision: revision
  })
  expect(screen.getByText('Page not verified')).toBeVisible()
})

it('offers explicit revision-bound removal of a historical pending mapping without showing a quote', async () => {
  const revision = 'c'.repeat(64)
  let removed = false
  vi.mocked(api).mockClear()
  vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'DELETE') {
      removed = true
      return undefined
    }
    return {
      status: 'page-not-verified',
      source: null,
      mapping_revision: removed ? 'd'.repeat(64) : revision,
      invalid_mapping: false,
      pending_reconfirmation: !removed
    }
  })
  vi.mocked(listDocuments).mockResolvedValue([])
  render(
    <SyllabusSourcePanel
      tree={[
        {
          id: 'fixture',
          title: 'Retained topic',
          parent_id: null,
          kind: 'topic',
          paper: null,
          reviewed: false,
          source: 'draft',
          target_pages: null,
          children: []
        }
      ]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Map exact syllabus passage' }))
  fireEvent.change(screen.getByLabelText('Syllabus node'), { target: { value: 'fixture' } })
  const clear = await screen.findByRole('button', { name: 'Clear historical mapping' })
  expect(clear).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Open verified local page' })).not.toBeInTheDocument()
  expect(screen.getByText(/needs reconfirmation against the current ontology/)).toBeVisible()
  fireEvent.click(
    screen.getByLabelText('I confirm removal of only this historical syllabus mapping.')
  )
  fireEvent.click(clear)
  await waitFor(() => expect(clear).not.toBeInTheDocument())
  expect(api).toHaveBeenCalledWith('DELETE', '/syllabus/source-reference/fixture', {
    expected_mapping_revision: revision
  })
})
