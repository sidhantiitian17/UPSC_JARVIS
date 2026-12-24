import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ReferenceComparison } from './reference-comparison'

const attempt = {
  id: 12,
  revision: 2,
  status: 'submitted' as const,
  answer: 'One answer paragraph.\n\nSecond paragraph.'
}
const quote = 'Fictional local evidence.'
const passage = {
  document_id: 7,
  chunk_id: 21,
  page: 2,
  ordinal: 0,
  char_start: 0,
  char_end: quote.length,
  quote,
  source_digest: 'a'.repeat(64),
  book_sha256: 'b'.repeat(64)
}
function setup(failure: 'source' | 'revision' | 'answer' | null = null): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.path === '/library/documents')
      return {
        status: 200,
        body: [
          {
            id: 7,
            title: 'Fictional PDF',
            path: '/private/hidden.pdf',
            scanned: false,
            chunks: 1,
            page_count: 2
          }
        ]
      }
    if (req.path === '/library/documents/7/pages/2/chunks')
      return {
        status: 200,
        body: [
          {
            id: 21,
            page: 2,
            ordinal: 0,
            char_start: 0,
            char_end: quote.length,
            text: quote
          }
        ]
      }
    if (req.path === '/mains/value-bank/preview') return { status: 200, body: passage }
    if (req.path === '/library/compare/recheck')
      return {
        status: 200,
        body: failure === 'source' ? { ...passage, book_sha256: 'c'.repeat(64) } : passage
      }
    if (req.path === '/mains/attempts/12')
      return {
        status: 200,
        body: {
          ...attempt,
          revision: failure === 'revision' ? 3 : 2,
          answer: failure === 'answer' ? 'Different saved answer.' : attempt.answer
        }
      }
    return { status: 404, body: null }
  })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  return api
}
async function preview(
  failure: 'source' | 'revision' | 'answer' | null = null
): Promise<{ user: ReturnType<typeof userEvent.setup>; api: ReturnType<typeof vi.fn> }> {
  const api = setup(failure),
    user = userEvent.setup()
  render(<ReferenceComparison attempt={attempt} />)
  await user.click(screen.getByRole('button', { name: 'Compare with a reference' }))
  expect(screen.getByRole('checkbox', { name: /Select a reference paragraph/ })).toBeDisabled()
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('checkbox', { name: /mine or authorized/ }))
  await user.click(screen.getByRole('checkbox', { name: /Select a reference paragraph/ }))
  await user.click(screen.getByRole('button', { name: 'Load indexed local PDFs' }))
  await screen.findByRole('option', { name: 'Fictional PDF' })
  await user.selectOptions(screen.getByLabelText('Reference PDF'), '7')
  const page = screen.getByLabelText('Reference page')
  await user.clear(page)
  await user.type(page, '2')
  await user.click(screen.getByRole('button', { name: 'Load reference paragraphs' }))
  await user.click(await screen.findByRole('button', { name: 'Preview reference paragraph 1' }))
  await screen.findByRole('region', { name: 'Exact reference preview' })
  expect(screen.queryByRole('article')).not.toBeInTheDocument()
  return { user, api }
}
it('uses explicit exact local source and saved revision recheck without writing or disclosing private file path', async () => {
  const { user, api } = await preview()
  await user.click(screen.getByRole('button', { name: 'Recheck PDF and saved answer to compare' }))
  const answer = await screen.findByRole('article', { name: 'Your submitted answer' })
  const reference = screen.getByRole('article', { name: 'Your reference passage' })
  expect(within(answer).getByLabelText('Your submitted answer structure')).toHaveTextContent(
    '5 whitespace-delimited words · 2 blank-line-separated paragraphs'
  )
  expect(within(reference).getByLabelText('Your reference passage structure')).toHaveTextContent(
    '3 whitespace-delimited words · 1 blank-line-separated paragraphs'
  )
  expect(reference).toHaveTextContent(quote)
  expect(screen.getByText(/saved answer revision 2/)).toBeVisible()
  expect(screen.getByText(/No semantic improvement/)).toBeVisible()
  expect(document.body.textContent).not.toContain('/private/hidden.pdf')
  const annotation = screen.getByLabelText('Private comparison annotation (not saved)')
  await user.type(annotation, 'My private observation')
  expect(api.mock.calls.map(([request]) => request)).toEqual([
    { method: 'GET', path: '/library/documents' },
    { method: 'GET', path: '/library/documents/7/pages/2/chunks' },
    { method: 'POST', path: '/mains/value-bank/preview', body: { document_id: 7, chunk_id: 21 } },
    {
      method: 'POST',
      path: '/library/compare/recheck',
      body: { document_id: 7, chunk_id: 21, source_digest: passage.source_digest }
    },
    { method: 'GET', path: '/mains/attempts/12' }
  ])
  await user.click(screen.getByRole('checkbox', { name: /mine or authorized/ }))
  expect(screen.queryByRole('article')).not.toBeInTheDocument()
  expect(annotation).not.toBeInTheDocument()
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
})
it.each(['source', 'revision', 'answer'] as const)(
  'refuses stale %s before comparing',
  async (failure) => {
    const { user, api } = await preview(failure)
    await user.click(
      screen.getByRole('button', { name: 'Recheck PDF and saved answer to compare' })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify')
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'Exact reference preview' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByLabelText('Private comparison annotation (not saved)')
    ).not.toBeInTheDocument()
    if (failure === 'source')
      expect(api.mock.calls.some(([r]) => r.path === '/mains/attempts/12')).toBe(false)
  }
)
