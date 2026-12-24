import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SourceQuestionBuilder } from './source-question-builder'

afterEach(() => vi.unstubAllGlobals())

it('previews a source, re-reviews owner edits and saves only with explicit private confirmation', async () => {
  const source = {
    document_id: 1,
    chunk_id: 2,
    page: 3,
    quote: 'Invented source evidence.',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64)
  }
  const original = 'Discuss the fictional example.'
  const edited = 'Discuss the revised fictional example.'
  const base = '/mains/questions/source-builder'
  const api = vi.fn(async ({ path, body }: { path: string; body?: { edited_prompt?: string } }) => {
    if (path === '/syllabus/tree')
      return {
        status: 200,
        body: [
          {
            id: 'parent',
            title: 'Parent',
            kind: 'topic',
            reviewed: true,
            children: [
              {
                id: 'micro',
                title: 'Reviewed fictional node',
                kind: 'microtheme',
                reviewed: true,
                children: []
              },
              {
                id: 'draft',
                title: 'Unreviewed fictional node',
                kind: 'microtheme',
                reviewed: false,
                children: []
              }
            ]
          }
        ]
      }
    if (path === base + '/preview')
      return {
        status: 200,
        body: {
          status: 'offline-practice-template',
          node_id: 'micro',
          node_title: 'Reviewed fictional node',
          directive: 'Discuss',
          marks: 10,
          target_words: 150,
          duration_seconds: 420,
          prompt: body?.edited_prompt ?? original,
          source,
          review_digest: body?.edited_prompt ? 'd'.repeat(64) : 'c'.repeat(64)
        }
      }
    if (path === base + '/save') return { status: 201, body: { id: 1 } }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  const onSaved = vi.fn()
  render(<SourceQuestionBuilder disabled={false} onSaved={onSaved} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Build from reviewed local source' }))
  await screen.findByRole('option', { name: 'Reviewed fictional node' })
  expect(
    screen.queryByRole('option', { name: 'Unreviewed fictional node' })
  ).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Reviewed microtheme'), { target: { value: 'micro' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview source question' }))
  expect(await screen.findByText(source.quote)).toBeVisible()
  const save = screen.getByRole('button', { name: 'Save reviewed source question' })
  expect(save).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Edit practice question'), { target: { value: edited } })
  const approve = screen.getByLabelText('I confirm this exact reviewed practice question.')
  expect(approve).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Review exact edited question' }))
  await waitFor(() => expect(approve).toBeEnabled())
  fireEvent.click(approve)
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByLabelText('I may use the selected local source privately.'))
  expect(save).toBeEnabled()
  expect(onSaved).not.toHaveBeenCalled()
  fireEvent.click(save)
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: base + '/save',
    body: {
      node_id: 'micro',
      directive: 'Discuss',
      marks: 10,
      edited_prompt: edited,
      review_digest: 'd'.repeat(64),
      confirmed: true,
      allow_private_use: true
    }
  })
  expect(screen.getByRole('status')).toHaveTextContent(/historical question saved/i)
})
