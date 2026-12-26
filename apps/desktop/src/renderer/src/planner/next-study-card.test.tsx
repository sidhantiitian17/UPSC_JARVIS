import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { NextStudyCard } from './next-study-card'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

const payload = {
  date: '2026-12-25',
  exam_date: '2027-01-24',
  days_left: 30,
  mode: 'last_60',
  plan_hash: 'a'.repeat(64),
  planner_changed: false,
  note: 'Sirf sujhaav hai; planner apne aap nahi badlega.',
  signals: [
    { kind: 'drift', enough_data: false, found: 0, note: 'Not enough data yet.' }
  ],
  suggestions: [
    {
      id: 'forgetting_risk:fr',
      kind: 'forgetting_risk',
      node_id: 'fr',
      title: 'Fundamental Rights',
      action: 'revise',
      reason: 'Fundamental Rights bhoolne ke risk mein hai: 8 cards target se neeche.',
      data: { below_target: 8, due_now: 7 },
      detail: [],
      also: ['source_budget'],
      score: 90,
      approved: false
    }
  ]
}

it('loads only on tap, shows reason and data, approves with plan hash', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(payload)
    .mockResolvedValueOnce({
      ...payload,
      suggestions: [{ ...payload.suggestions[0], approved: true }]
    })
  const user = userEvent.setup()
  render(<NextStudyCard />)
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Aaj ki list banao' }))
  expect(api).toHaveBeenCalledWith('GET', '/planner/next-study')
  expect(await screen.findByText(/bhoolne ke risk mein hai/)).toBeVisible()
  expect(screen.getByText(/below_target: 8/)).toBeVisible()
  expect(screen.getByText(/30 din baaki/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Approve karo' }))
  expect(api).toHaveBeenCalledWith('POST', '/planner/next-study/approve', {
    date: '2026-12-25',
    suggestion_ids: ['forgetting_risk:fr'],
    plan_hash: 'a'.repeat(64)
  })
  expect(await screen.findByRole('button', { name: /Approved/ })).toBeVisible()
})

it('shows an honest error when the list cannot load', async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error('down'))
  const user = userEvent.setup()
  render(<NextStudyCard />)
  await user.click(screen.getByRole('button', { name: 'Aaj ki list banao' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/nahi aa saki/)
})
