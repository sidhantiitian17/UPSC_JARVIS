import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { EthicsCasePanel } from './ethics-case-panel'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requires exact owner consent and resets self-checks when a case changes', async () => {
  vi.mocked(api).mockImplementation(async (method, path, body) => {
    expect(path).toBe('/mains/ethics-case')
    if (method === 'GET') return { draft: null }
    if (method === 'PUT') {
      const request = body as Record<string, unknown>
      expect(request.confirm).toBe(true)
      expect(request.private_use).toBe(true)
      return { record_id: 'a'.repeat(32), revision: 0, case: request.case, review: request.review }
    }
    throw Error('Unexpected action')
  })
  const user = userEvent.setup()
  render(<EthicsCasePanel />)
  await user.click(screen.getByRole('button', { name: 'Open ethics case' }))
  await user.type(await screen.findByLabelText('Private case scenario'), 'Fictional allocation')
  await user.type(screen.getByLabelText('Stakeholder 1'), 'Applicants')
  await user.type(screen.getByLabelText('Option 1 action'), 'Queue')
  await user.type(screen.getByLabelText('Option 2 action'), 'Triage')
  const check = screen.getByLabelText('Did I identify affected groups and their interests?')
  await user.selectOptions(check, 'true')
  const permission = screen.getByRole('checkbox', {
    name: /confirm saving this exact case/
  })
  await user.click(permission)
  await user.type(screen.getByLabelText('Ethical dilemma'), 'Fairness')
  expect(check).toHaveValue('null')
  expect(permission).not.toBeChecked()
  const save = screen.getByRole('button', { name: 'Save private ethics case' })
  expect(save).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
  // Typing the case and answering the self-check rubric writes nothing yet.
  expect(vi.mocked(api).mock.calls.filter((call) => call[0] === 'PUT')).toHaveLength(0)
  await user.selectOptions(check, 'false')
  await user.click(permission)
  await user.click(save)
  await waitFor(() => expect(screen.getByText('Private ethics case saved.')).toBeVisible())
  expect(api).toHaveBeenLastCalledWith(
    'PUT',
    '/mains/ethics-case',
    expect.objectContaining({
      record_id: null,
      revision: null,
      review: {
        stakeholders: false,
        dilemma: null,
        alternatives: null,
        tradeoffs: null,
        decision: null
      },
      confirm: true,
      private_use: true
    })
  )
})
