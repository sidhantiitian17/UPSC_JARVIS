import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { RecallCycles } from './recall-cycles'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('loads distinct card stage counts and unknowns without scheduling or claiming mastery', async () => {
  const call = vi.mocked(api).mockResolvedValue({
    stage_days: [1, 3, 7, 14],
    unassigned_cards: 2,
    groups: [
      {
        node_id: 'a',
        title: 'Federalism',
        eligible_cards: 2,
        unknown_cards: 1,
        anchored_cards: 1,
        stage_counts: [1, 1, 0, 0],
        cards: [
          { card_id: 1, pyq_id: 'Synthetic A', stage: 2 },
          { card_id: 2, pyq_id: 'Synthetic B', stage: null }
        ]
      }
    ],
    interpretation: 'Historical checkpoints, not mastery.'
  })
  render(<RecallCycles />)
  expect(call).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Load recall cycles' }))
  expect(await screen.findByText('Federalism')).toBeVisible()
  expect(screen.getByText('1 of 2 cards anchored · 1 unknown')).toBeVisible()
  expect(
    screen.getByText('2 active cards lack an exact qualifying microtheme/source binding.')
  ).toBeVisible()
  expect(screen.getByText('R4 · ≥14d')).toBeVisible()
  fireEvent.click(screen.getByText('Individual card evidence'))
  expect(screen.getByText('Synthetic A: R2 reached')).toBeVisible()
  expect(screen.getByText('Synthetic B: Unknown')).toBeVisible()
  expect(call).toHaveBeenCalledExactlyOnceWith('GET', '/review/recall-cycles')
})
