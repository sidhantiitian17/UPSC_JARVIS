import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { OpinionBank } from './opinion-bank'

afterEach(() => vi.unstubAllGlobals())

it('opens private reasoning explicitly, rechecks a stale source without quote and saves only confirmed edits', async () => {
  const id = 'a'.repeat(32)
  const revision = 'b'.repeat(64)
  const source = { document_id: 1, chunk_id: 2, source_digest: 'c'.repeat(64) }
  const row = {
    id,
    revision,
    issue: 'Fictional issue',
    source_status: 'pending-check',
    source,
    pro: 'Invented private pro',
    con: 'Invented private con',
    tradeoff: 'Invented private tradeoff',
    conclusion: 'Invented conclusion'
  }
  const edited = { ...row, revision: 'd'.repeat(64), conclusion: 'Revised conclusion' }
  let saved = false
  const api = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    if (path === '/opinions')
      return {
        status: 200,
        body: [
          {
            id,
            issue: row.issue,
            revision: saved ? edited.revision : revision,
            source_status: 'pending-check'
          }
        ]
      }
    if (path === '/opinions/' + id && method === 'GET') return { status: 200, body: row }
    if (path === '/opinions/' + id + '/source-review')
      return { status: 200, body: { status: 'pending-check', passage: null } }
    if (path === '/opinions/' + id && method === 'PUT') {
      saved = true
      return { status: 200, body: edited }
    }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  render(<OpinionBank />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open private opinion bank' }))
  const open = await screen.findByRole('button', { name: 'Open opinion Fictional issue' })
  expect(screen.queryByText(row.pro)).not.toBeInTheDocument()
  fireEvent.click(open)
  expect(await screen.findByLabelText('Arguments for')).toHaveValue(row.pro)
  expect(screen.getByText(/pending verification/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck saved source' }))
  expect(await screen.findByText(/Source changed or unavailable/)).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/opinions/' + id + '/source-review',
    body: { expected_revision: revision, confirmed: true }
  })
  expect(document.querySelector('blockquote')).toBeNull()
  fireEvent.change(screen.getByLabelText('Reasoned conclusion'), {
    target: { value: edited.conclusion }
  })
  const save = screen.getByRole('button', { name: 'Save private opinion' })
  expect(save).toBeDisabled()
  fireEvent.click(
    screen.getByLabelText(
      'I confirm saving my own private reasoning and any selected authorized local source.'
    )
  )
  expect(save).toBeEnabled()
  fireEvent.click(save)
  await waitFor(() => expect(saved).toBe(true))
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/opinions/' + id,
    body: {
      issue: row.issue,
      pro: row.pro,
      con: row.con,
      tradeoff: row.tradeoff,
      conclusion: edited.conclusion,
      confirmed: true,
      expected_revision: revision,
      source_action: 'keep',
      source: null
    }
  })
  expect(await screen.findByText('Private owner opinion saved.')).toBeVisible()
})
