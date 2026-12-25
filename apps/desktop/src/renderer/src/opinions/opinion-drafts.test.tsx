import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { OpinionDrafts } from './opinion-drafts'

type Draft = components['schemas']['OpinionDraft']
const headline = {
  source_id: 'pib',
  source_name: 'PIB',
  title: 'Water meters planned',
  url: 'https://www.pib.gov.in/one',
  published_at: '2026-12-20T05:00:00+00:00',
  provenance: 'publisher_feed',
  summary: null
}
const draft: Draft = {
  id: 3,
  status: 'unverified',
  headlines: [headline],
  issue: 'Should villages meter water?',
  parts: { pro: 'For.', con: 'Against 35.', tradeoff: 'Between.', conclusion: 'End.' },
  guide: { pro: 'Who gains?', con: 'Who loses?', tradeoff: 'Which two?', conclusion: 'Your view?' },
  figures_to_check: ['35'],
  model: 'ollama: small',
  note: null
}

it('drafts both sides from a chosen headline and keeps only a confirmed rewrite', async () => {
  const user = userEvent.setup()
  const bridge = vi.fn(({ method, path }: { method: string; path: string; body?: unknown }) => {
    if (path.startsWith('/current-affairs/digest'))
      return Promise.resolve({ status: 200, body: { items: [headline] } })
    if (method === 'GET') return Promise.resolve({ status: 200, body: [] })
    if (path.endsWith('/keep'))
      return Promise.resolve({
        status: 409,
        body: { detail: 'Rewrite the arguments against in your own words first.' }
      })
    return Promise.resolve({ status: 201, body: draft })
  })
  vi.stubGlobal('jarvis', { api: bridge })
  render(<OpinionDrafts />)
  await user.click(screen.getByRole('button', { name: 'Choose saved headlines' }))
  await user.click(await screen.findByLabelText('Water meters planned'))
  await user.click(screen.getByRole('button', { name: 'Draft both sides with AI' }))
  expect(await screen.findByRole('heading', { name: 'Unverified AI draft' })).toBeInTheDocument()
  expect(bridge).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'POST',
      path: '/interview/opinion-drafts',
      body: { headlines: [{ source_id: 'pib', url: headline.url }], use_ai: true }
    })
  )
  expect(screen.getByText(/check or remove: 35/)).toBeInTheDocument()
  const keep = screen.getByRole('button', { name: 'Keep in opinion bank' })
  expect(keep).toBeDisabled()
  const mine = screen.getByRole('checkbox', { name: /my own reasoning/ })
  await user.click(mine)
  expect(keep).toBeEnabled()
  await user.type(screen.getByLabelText(/^Arguments in favour/), ' More.')
  expect(mine).not.toBeChecked() // a change needs a fresh confirmation
  await user.click(mine)
  await user.click(keep)
  expect(await screen.findByRole('alert')).toHaveTextContent('Rewrite the arguments against')
  expect(screen.getByLabelText(/^Arguments in favour/)).toHaveValue('For. More.')
})
