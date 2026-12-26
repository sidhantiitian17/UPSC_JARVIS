import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import FoundationLinks from './syllabus.bottom.30.foundation-links'

type Link = components['schemas']['TopicLink']
type Request = { method: string; path: string; body?: unknown }

const gs2 = { id: 'gs2', title: 'GS Paper II' }
const gs3 = { id: 'gs3', title: 'GS Paper III' }
const link = (topic: string, needs: string, more: Partial<Link> = {}): Link => ({
  topic: { id: topic, title: `Topic ${topic}` },
  needs: { id: needs, title: `Topic ${needs}` },
  paper: gs2,
  why: `Because of ${needs}.`,
  state: 'suggested',
  ...more
})
const node = (id: string, title: string, children: object[] = []): object => ({
  id,
  title,
  children
})

let links: Link[]
let answer: { status: number; body: unknown } | null
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  if (request.path === '/syllabus/tree')
    return {
      status: 200,
      body: [node('gs2', 'GS Paper II', [node('a', 'Alpha'), node('b', 'Beta')])]
    }
  if (request.method === 'POST' && answer) return answer
  return {
    status: 200,
    body: { links, undecided: links.filter((l) => l.state === 'suggested').length }
  }
})
const posts = (): unknown[] =>
  api.mock.calls.filter(([r]) => r.method === 'POST').map(([r]) => r.body)

beforeEach(() => {
  links = [
    link('bill', 'house'),
    link('money', 'income', { paper: gs3 }),
    link('rights', 'preamble', { state: 'rejected' }),
    link('own', 'other', { state: 'own', why: null })
  ]
  answer = null
  api.mockClear()
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
})

const show = async (): Promise<HTMLElement> => {
  render(<FoundationLinks />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Review the links' }))
  return screen.findByRole('list', { name: 'Links between topics' })
}
const row = (name: string): HTMLElement => screen.getByText(`Topic ${name}`).closest('li')!

it('loads only when opened and says how many are not decided', async () => {
  const list = await show()
  expect(within(list).getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByText(/2 not looked at yet/)).toBeInTheDocument()
  expect(screen.getByText(/drafted by the assistant, not taken from UPSC/)).toBeInTheDocument()
})

it('filters by paper and by text', async () => {
  const list = await show()
  fireEvent.change(screen.getByLabelText('Paper'), { target: { value: 'gs3' } })
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Paper'), { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Find a link'), { target: { value: 'PREAMBLE' } })
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Find a link'), { target: { value: 'zzz' } })
  expect(screen.getByText('No link matches.')).toBeInTheDocument()
})

it('offers what each state allows and sends the decision', async () => {
  await show()
  expect(within(row('rights')).queryByRole('button', { name: /Confirm/ })).toBeNull()
  expect(within(row('own')).getByRole('button', { name: /Remove/ })).toBeInTheDocument()
  links = [...links.slice(1), link('bill', 'house', { state: 'confirmed' })]
  fireEvent.click(within(row('bill')).getByRole('button', { name: /Confirm/ }))
  expect(await screen.findByText('Confirmed by you')).toBeInTheDocument()
  // It stays in its place, so that a slip can be undone at once.
  expect(screen.getAllByRole('listitem')[0]).toBe(row('bill'))
  fireEvent.click(within(row('bill')).getByRole('button', { name: /Undo/ }))
  await waitFor(() =>
    expect(posts()).toEqual([
      { topic: 'bill', node: 'house', decision: 'confirm' },
      { topic: 'bill', node: 'house', decision: 'undo' }
    ])
  )
})

it('shows a long list in steps', async () => {
  links = Array.from({ length: 45 }, (_, i) => link(`t${i}`, `n${i}`))
  const list = await show()
  expect(within(list).getAllByRole('listitem')).toHaveLength(20)
  fireEvent.click(screen.getByRole('button', { name: 'Show 20 more of 25' }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(40)
})

it('adds an own link from two chosen topics and shows a refusal', async () => {
  await show()
  const topic = await screen.findByLabelText('This topic')
  const add = screen.getByRole('button', { name: 'Add link' })
  expect(add).toBeDisabled()
  fireEvent.change(topic, { target: { value: 'Alpha (GS Paper II)' } })
  fireEvent.change(screen.getByLabelText('needs this one first'), { target: { value: 'Bet' } })
  expect(add).toBeDisabled()
  fireEvent.change(screen.getByLabelText('needs this one first'), {
    target: { value: 'Beta (GS Paper II)' }
  })
  answer = { status: 409, body: { detail: 'This would close a loop.' } }
  fireEvent.click(add)
  expect(await screen.findByRole('alert')).toHaveTextContent('close a loop')
  expect(topic).toHaveValue('Alpha (GS Paper II)')
  answer = null
  fireEvent.click(add)
  await waitFor(() => expect(topic).toHaveValue(''))
  expect(posts()).toEqual(Array(2).fill({ topic: 'a', node: 'b', decision: 'add' }))
})

it('says when the links cannot be loaded and can try again', async () => {
  api.mockResolvedValueOnce({ status: 500, body: null })
  render(<FoundationLinks />)
  fireEvent.click(screen.getByRole('button', { name: 'Review the links' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('list', { name: 'Links between topics' })).toBeInTheDocument()
})
