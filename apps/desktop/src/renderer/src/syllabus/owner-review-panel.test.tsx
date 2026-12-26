import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { OwnerReviewPanel } from './owner-review-panel'
import { OwnerStatusCard } from './owner-status-card'

const ROSTER = 'a'.repeat(64)
type Req = { method: string; path: string; body?: Record<string, unknown> }
type Item = {
  id: string
  title: string
  kind: string
  parent_id: string | null
  reviewed: boolean
  source: string
  target_pages: number | null
}

const item = (id: string, title: string): Item => ({
  id,
  title,
  kind: 'topic',
  parent_id: null,
  reviewed: false,
  source: 'draft',
  target_pages: null
})

function setup(fail?: { status: number; body: unknown }): Req[] {
  const nodes = [item('gs2.t', 'Rights'), item('gs2.t.a', 'Equality'), item('gs2.t.b', 'Freedom')]
  const writes: Req[] = []
  vi.stubGlobal('jarvis', {
    api: vi.fn(async (req: Req) => {
      if (req.method === 'GET')
        return {
          status: 200,
          body: {
            roster_sha256: ROSTER,
            nodes: nodes.map((n) => ({ ...n })),
            impact: { current_affairs_approvals: 2, source_references: 1, topic_schedules: 0 }
          }
        }
      writes.push(req)
      if (fail) return fail
      if (req.method === 'PUT') nodes[0].target_pages = req.body?.target_pages as number | null
      else
        for (const n of nodes)
          if ((req.body?.node_ids as string[]).includes(n.id))
            n.reviewed = req.body?.reviewed as boolean
      return { status: 200, body: {} }
    })
  })
  render(<OwnerReviewPanel nodeId="gs2.t" onChanged={async () => undefined} onClose={vi.fn()} />)
  return writes
}

afterEach(() => vi.unstubAllGlobals())

it('writes nothing until asked and then marks only the one item', async () => {
  const writes = setup()
  const mark = await screen.findByRole('button', { name: 'Mark 1 item as reviewed' })
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  expect(screen.getByText(/2 news approvals/)).toBeVisible()
  expect(writes).toEqual([])
  await userEvent.click(mark)
  expect(await screen.findByText('1 item marked as reviewed.')).toBeVisible()
  expect(writes).toEqual([
    {
      method: 'POST',
      path: '/syllabus/owner-review',
      body: { node_ids: ['gs2.t'], reviewed: true, expected_roster_sha256: ROSTER }
    }
  ])
  await userEvent.click(await screen.findByRole('button', { name: 'Undo review of 1 item' }))
  await waitFor(() => expect(writes[1]?.body?.reviewed).toBe(false))
})

it('lists a whole branch before it can be marked, and marks exactly that list', async () => {
  const writes = setup()
  await userEvent.click(await screen.findByRole('checkbox'))
  const list = screen.getByRole('list', { name: 'Items this applies to' })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent?.split(' ')[0])
  ).toEqual(['Rights', 'Equality', 'Freedom'])
  await userEvent.click(screen.getByRole('button', { name: 'Mark 3 items as reviewed' }))
  await screen.findByText('3 items marked as reviewed.')
  expect(writes[0].body?.node_ids).toEqual(['gs2.t', 'gs2.t.a', 'gs2.t.b'])
})

it('sets and removes a target, refusing numbers out of range', async () => {
  const writes = setup()
  const input = await screen.findByLabelText('Target pages for this item')
  const save = screen.getByRole('button', { name: 'Save target' })
  await userEvent.type(input, '5001')
  expect(save).toBeDisabled()
  await userEvent.clear(input)
  await userEvent.type(input, '120')
  await userEvent.click(save)
  expect(await screen.findByText('Page target saved.')).toBeVisible()
  await userEvent.click(await screen.findByRole('button', { name: 'Remove target' }))
  await screen.findByText('Page target removed.')
  expect(writes.map((w) => w.body?.target_pages)).toEqual([120, null])
})

it('says why a stale list was refused and never claims success', async () => {
  setup({
    status: 409,
    body: { detail: 'The syllabus changed since you opened this. Look again.' }
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Mark 1 item as reviewed' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Look again')
  expect(screen.queryByText(/marked as reviewed\./)).not.toBeInTheDocument()
})

it('shows a lapsed choice with old and new wording until the owner removes it', async () => {
  const base = {
    available: true,
    roster_sha256: ROSTER,
    total_nodes: 9,
    reviewed_nodes: 0,
    sociology_papers: [],
    damaged: 0
  }
  const api = vi.fn(async () => ({ status: 200, body: { ...base, lapsed: [] } }))
  vi.stubGlobal('jarvis', { api })
  const onStatus = vi.fn()
  render(
    <OwnerStatusCard
      status={{
        ...base,
        lapsed: [
          {
            id: 'gs2.t',
            saved_title: 'Old words',
            current_title: 'New words',
            reason: 'title-changed',
            was_reviewed: true,
            target_pages: 40
          }
        ]
      }}
      onStatus={onStatus}
    />
  )
  expect(screen.getByText('Before: Old words')).toBeVisible()
  expect(screen.getByText('Now: New words')).toBeVisible()
  expect(screen.getByText('was reviewed · target was 40 pages')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Remove the old choice for Old words' }))
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'DELETE',
    path: '/syllabus/owner-review/lapsed/gs2.t',
    body: undefined
  })
  expect(onStatus).toHaveBeenCalledWith({ ...base, lapsed: [] })
})

it('shows Sociology progress per paper and opens the next subject chunk without writing', async () => {
  const api = vi.fn(async () => ({ status: 200, body: {} }))
  vi.stubGlobal('jarvis', { api })
  const onReview = vi.fn()
  render(
    <OwnerStatusCard
      status={{
        available: true,
        roster_sha256: ROSTER,
        total_nodes: 286,
        reviewed_nodes: 3,
        damaged: 0,
        lapsed: [],
        sociology_papers: [
          {
            paper: 'SOC1',
            title: 'Sociology Paper I: Fundamentals of Sociology',
            total_nodes: 181,
            reviewed_nodes: 3,
            unreviewed_nodes: 178,
            percent_reviewed: 2,
            subjects_total: 10,
            subjects_fully_reviewed: 0,
            next_subject: {
              id: 'soc1.s1',
              title: 'Sociology - The Discipline',
              total_nodes: 12,
              reviewed_nodes: 3,
              unreviewed_nodes: 9
            }
          },
          {
            paper: 'SOC2',
            title: 'Sociology Paper II: Indian Society: Structure and Change',
            total_nodes: 105,
            reviewed_nodes: 0,
            unreviewed_nodes: 105,
            percent_reviewed: 0,
            subjects_total: 3,
            subjects_fully_reviewed: 0,
            next_subject: {
              id: 'soc2.a',
              title: 'Introducing Indian Society',
              total_nodes: 19,
              reviewed_nodes: 0,
              unreviewed_nodes: 19
            }
          }
        ]
      }}
      onStatus={vi.fn()}
      onReview={onReview}
    />
  )
  const section = screen.getByRole('region', { name: 'Sociology review progress' })
  expect(within(section).getByText('3 of 181 reviewed')).toBeVisible()
  expect(within(section).getByText('0 of 105 reviewed')).toBeVisible()
  expect(within(section).getByText(/nothing is marked for you/i)).toBeVisible()
  await userEvent.click(
    within(section).getByRole('button', {
      name: 'Review next subject: Sociology - The Discipline'
    })
  )
  expect(onReview).toHaveBeenCalledExactlyOnceWith('soc1.s1', expect.anything())
  expect(api).not.toHaveBeenCalled()
})
