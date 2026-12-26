import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { DayThirty } from './day-thirty'

vi.mock('../api/client', () => ({ api: vi.fn() }))

type Report = components['schemas']['ThenAndNow']
type Topic = components['schemas']['TopicThenAndNow']

const pyq: components['schemas']['KindThenAndNow'] = {
  kind: 'pyq',
  label: 'Past UPSC questions',
  then_from: '2026-11-22',
  then_to: '2026-11-28',
  then: { right: 3, total: 9 },
  now: { right: 8, total: 10 },
  verdict: 'better',
  seen_before: 4,
  note: 'You had answered 4 of the 10 recent questions before.'
}

const topic = (over: Partial<Topic>): Topic => ({
  node_id: 'a',
  title: 'Parliament',
  state: 'better',
  day: 34,
  opens_on: '2026-12-01',
  sentence: 'Better than at the start.',
  headline: pyq,
  others: [],
  missing: [],
  ...over
})

const report = (...topics: Topic[]): Report => {
  const counts = { better: 0, within_chance: 0, lower: 0, waiting: 0, thin: 0 }
  topics.forEach((t) => (counts[t.state] += 1))
  return { as_of: '2026-12-25', counts, topics, interpretation: 'Counts answers, not hours.' }
}

async function open(): Promise<void> {
  render(<DayThirty />)
  await userEvent.click(screen.getByRole('button', { name: 'Compare my topics' }))
}

beforeEach(() => vi.mocked(api).mockReset())

it('reads only on request and shows both counts with the kind in plain words', async () => {
  vi.mocked(api).mockResolvedValue(report(topic({})))
  render(<DayThirty />)
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Compare my topics' }))
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/competence/then-and-now')
  const row = await screen.findByRole('listitem', { name: 'Parliament' })
  expect(within(row).getByText('Day 1 → Day 34')).toBeVisible()
  expect(within(row).getByText('Past UPSC questions')).toBeVisible()
  expect(within(row).getByText('3 of 9 right')).toBeVisible()
  expect(within(row).getByText('8 of 10 right')).toBeVisible()
  expect(within(row).getByText('Better than at the start.')).toBeVisible()
  expect(within(row).getByText(pyq.note)).toBeVisible()
  expect(within(row).getByText('Start: 22 Nov to 28 Nov.')).toBeVisible()
  expect(within(row).queryByRole('group')).toBeNull()
  expect(screen.getByText('Counts answers, not hours.')).toBeVisible()
})

it('keeps other kinds apart and names their own verdict', async () => {
  const check = {
    ...pyq,
    kind: 'check' as const,
    label: 'Recall checks, right after reading',
    then: { right: 6, total: 7 },
    now: { right: 4, total: 13 },
    verdict: 'lower' as const
  }
  vi.mocked(api).mockResolvedValue(report(topic({ others: [check] })))
  await open()
  const summary = await screen.findByText('Other kinds of question (1)')
  expect(screen.getByText('6 of 7 right')).not.toBeVisible()
  await userEvent.click(summary)
  expect(screen.getByText('6 of 7 right')).toBeVisible()
  expect(screen.getByText('Recall checks, right after reading · Lower')).toBeVisible()
})

it('lists waiting and thin topics briefly, with what is missing', async () => {
  vi.mocked(api).mockResolvedValue(
    report(
      topic({
        node_id: 'w',
        title: 'Judiciary',
        state: 'waiting',
        headline: null,
        sentence: 'Day 5. The comparison opens on 20 January 2027.'
      }),
      topic({
        node_id: 't',
        title: 'Federalism',
        state: 'thin',
        headline: null,
        sentence: 'Too few recent answers.',
        missing: ['2 of 5 different review questions in the last 14 days']
      })
    )
  )
  await open()
  const waiting = await screen.findByRole('list', { name: 'Not open yet' })
  expect(within(waiting).getByText('Judiciary')).toBeVisible()
  expect(within(waiting).getByText(/opens on 20 January 2027/)).toBeVisible()
  const thin = screen.getByRole('list', { name: 'Too few answers' })
  expect(within(thin).getByText(/2 of 5 different review questions/)).toBeVisible()
  expect(
    screen.getByText('0 better · 0 too close to call · 0 lower · 1 waiting · 1 need more answers')
  ).toBeVisible()
  expect(screen.queryByRole('list', { name: 'Compared topics' })).toBeNull()
})

it('explains how it starts when nothing was answered yet', async () => {
  vi.mocked(api).mockResolvedValue(report())
  await open()
  expect(await screen.findByText(/first recall check or past question/)).toBeVisible()
  expect(screen.queryByText(/0 better/)).toBeNull()
})

it('says when it is reading and lets me try again after a failure', async () => {
  let fail: (reason: Error) => void = () => undefined
  vi.mocked(api).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  await open()
  expect(screen.getByRole('status')).toHaveTextContent('Reading your answers')
  expect(screen.getByRole('button')).toBeDisabled()
  fail(new Error('down'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not compare your topics')
  vi.mocked(api).mockResolvedValue(report(topic({})))
  await userEvent.click(screen.getByRole('button', { name: 'Compare my topics' }))
  expect(await screen.findByText('8 of 10 right')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})
