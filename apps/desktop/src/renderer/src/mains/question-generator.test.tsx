import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { QuestionGenerator } from './question-generator'

afterEach(() => vi.unstubAllGlobals())

const url = 'https://news.example/story-7'
const topic = {
  node_id: 'made.councils',
  title: 'Fictional councils',
  path: 'Made-up governance',
  reviewed: false,
  sessions: 1,
  last_studied: '2026-01-02',
  headlines: [{ source_id: 'made-up', url, title: 'Pretend town news', published_at: '2026-01-01' }]
}
const draft = {
  label: 'Generated practice question, not from UPSC',
  prompt: 'Discuss fictional councils.',
  method: 'template',
  model: null,
  notice: 'Study AI is switched off in Settings.'
}

it('makes a question from an unreviewed studied topic and news, and saves it only when confirmed', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path.endsWith('/topics')) return { status: 200, body: { topics: [topic] } }
    if (path.endsWith('/draft')) return { status: 200, body: draft }
    return { status: 201, body: { id: 1 } }
  })
  vi.stubGlobal('jarvis', { api })
  const onSaved = vi.fn()
  const owner = userEvent.setup()
  render(<QuestionGenerator disabled={false} onSaved={onSaved} />)
  expect(api).not.toHaveBeenCalled()
  await owner.click(screen.getByRole('button', { name: 'Make a question from what I studied' }))
  await owner.selectOptions(await screen.findByLabelText('Studied topic'), 'made.councils')
  await owner.selectOptions(screen.getByLabelText('Linked news (optional)'), url)
  await owner.click(screen.getByRole('button', { name: 'Make question' }))
  expect(await screen.findByText(/not from UPSC · template/)).toBeVisible()
  expect(screen.getByText(draft.notice)).toBeVisible()
  const headline = { source_id: 'made-up', url }
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/questions/generator/draft',
    body: { node_id: 'made.councils', marks: 10, headline, directive: 'Discuss', use_ai: true }
  })
  const save = screen.getByRole('button', { name: 'Save generated question' })
  const confirm = screen.getByLabelText('I read this question and want to practise it.')
  await owner.click(confirm)
  expect(save).toBeEnabled()
  await owner.type(screen.getByLabelText('Generated question'), ' Edited.')
  expect(save).toBeDisabled()
  await owner.click(confirm)
  await owner.click(save)
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/questions/generator/save',
    body: {
      node_id: 'made.councils',
      marks: 10,
      headline,
      method: 'template',
      prompt: 'Discuss fictional councils. Edited.',
      confirmed: true
    }
  })
})

it('drops a drafted text when the topic or format changes', async () => {
  const api = vi.fn(async ({ path }: { path: string }) =>
    path.endsWith('/topics')
      ? { status: 200, body: { topics: [topic] } }
      : { status: 200, body: draft }
  )
  vi.stubGlobal('jarvis', { api })
  const owner = userEvent.setup()
  render(<QuestionGenerator disabled={false} onSaved={vi.fn()} />)
  await owner.click(screen.getByRole('button', { name: 'Make a question from what I studied' }))
  await owner.selectOptions(await screen.findByLabelText('Studied topic'), 'made.councils')
  await owner.click(screen.getByRole('button', { name: 'Make question' }))
  await screen.findByLabelText('Generated question')
  await owner.selectOptions(screen.getByLabelText('Marks for this question'), '15')
  expect(screen.queryByLabelText('Generated question')).not.toBeInTheDocument()
})
