import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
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

it('keeps private case and self-check across EN-HI-EN; saves exact worksheet only on explicit Hindi consent', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path, body) => {
    expect(path).toBe('/mains/ethics-case')
    if (method === 'GET') return { draft: null }
    if (method === 'PUT') {
      const request = body as Record<string, unknown>
      return { record_id: 'a'.repeat(32), revision: 0, case: request.case, review: request.review }
    }
    throw Error('Unexpected action')
  })
  const mounted = render(
    <LocaleProvider locale="en">
      <EthicsCasePanel />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open ethics case' }))
  fireEvent.change(await screen.findByLabelText('Private case scenario'), {
    target: { value: 'Exact private scenario' }
  })
  fireEvent.change(screen.getByLabelText('Stakeholder 1'), { target: { value: 'Original group' } })
  fireEvent.change(screen.getByLabelText('Option 1 action'), {
    target: { value: 'Original action A' }
  })
  fireEvent.change(screen.getByLabelText('Option 2 action'), {
    target: { value: 'Original action B' }
  })
  fireEvent.change(screen.getByLabelText('Did I identify affected groups and their interests?'), {
    target: { value: 'true' }
  })
  mounted.rerender(
    <LocaleProvider locale="hi">
      <EthicsCasePanel />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('निजी केस का परिदृश्य')).toHaveValue('Exact private scenario')
  expect(screen.getByLabelText('हितधारक 1')).toHaveValue('Original group')
  expect(screen.getByLabelText('विकल्प 2 कार्रवाई')).toHaveValue('Original action B')
  expect(screen.getByLabelText('क्या मैंने प्रभावित समूह और उनके हित पहचाने हैं?')).toHaveValue(
    'true'
  )
  const save = screen.getByRole('button', { name: 'निजी नैतिकता केस सहेजें' })
  expect(save).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('checkbox', { name: /इसी सटीक केस और अपनी स्व-जाँच/ }))
  expect(save).toBeEnabled()
  fireEvent.click(save)
  expect(await screen.findByText('निजी नैतिकता केस सहेजा गया।')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('PUT', '/mains/ethics-case', {
    record_id: null,
    revision: null,
    case: {
      prompt: 'Exact private scenario',
      stakeholders: [{ name: 'Original group', interest: '' }],
      dilemma: '',
      options: [
        { action: 'Original action A', benefits: '', harms: '' },
        { action: 'Original action B', benefits: '', harms: '' }
      ],
      decision: '',
      tradeoffs: ''
    },
    review: {
      stakeholders: true,
      dilemma: null,
      alternatives: null,
      tradeoffs: null,
      decision: null
    },
    confirm: true,
    private_use: true
  })
  mounted.rerender(
    <LocaleProvider locale="en">
      <EthicsCasePanel />
    </LocaleProvider>
  )
  expect(screen.getByText('Private ethics case saved.')).toBeVisible()
  expect(screen.getByLabelText('Private case scenario')).toHaveValue('Exact private scenario')
  expect(screen.getByRole('button', { name: 'Save private ethics case' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(2)
})
