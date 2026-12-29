import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RecoveryCard } from './recovery-card'
import { LocaleProvider } from '../i18n/locale-context'
import { PLANNER_MESSAGES } from '../i18n/screens/planner'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('shows ordinary and bounded optional recovery without any commit action', async () => {
  const ordinary = {
    free_minutes: 60,
    planned_minutes: 50,
    blocks: [{ kind: 'study', subject: 'Polity', minutes: 50 }],
    catch_up: false,
    notes: []
  }
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      yesterday_date: '2027-01-01',
      committed_minutes: 100,
      verified_minutes: 20,
      deficit_minutes: 80,
      allocated_recovery_minutes: 50,
      unallocated_deficit_minutes: 30,
      ordinary,
      recovery: { ...ordinary, blocks: [{ kind: 'recovery', subject: null, minutes: 50 }] }
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<RecoveryCard />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Remaining available minutes today'), {
    target: { value: '60' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview recovery options' }))
  expect(await screen.findByText(/80 min deficit/)).toBeInTheDocument()
  expect(screen.getByText(/30 min unallocated/)).toBeInTheDocument()
  expect(screen.getByText(/Ordinary plan/)).toBeInTheDocument()
  expect(screen.getByText(/Optional recovery variant/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /commit/i })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/planner/recovery',
    body: { remaining_minutes: 60 }
  })
})

for (const locale of ['en', 'hi'] as const) {
  it.each([
    {
      deficit: null,
      remaining: null,
      commitment: null,
      allocated: 0,
      expected: PLANNER_MESSAGES[locale].deficitUnknown
    },
    {
      deficit: 80,
      remaining: null,
      commitment: 100,
      allocated: 50,
      expected:
        locale === 'en'
          ? '80 min deficit · 50 min optional allocation · Unallocated minutes unknown'
          : '80 मिनट कमी · 50 मिनट वैकल्पिक आवंटन · अनआवंटित मिनट अज्ञात'
    },
    {
      deficit: 0,
      remaining: 0,
      commitment: 20,
      allocated: 0,
      expected:
        locale === 'en'
          ? '0 min deficit · 0 min optional allocation · 0 min unallocated'
          : '0 मिनट कमी · 0 मिनट वैकल्पिक आवंटन · 0 मिनट अनआवंटित'
    }
  ])(
    'renders $deficit deficit and $remaining unallocated honestly in ' + locale,
    async ({ deficit, remaining, commitment, allocated, expected }) => {
      const bridge = vi.fn(async () => ({
        status: 200,
        body: {
          yesterday_date: '2027-01-01',
          committed_minutes: commitment,
          verified_minutes: 20,
          deficit_minutes: deficit,
          allocated_recovery_minutes: allocated,
          unallocated_deficit_minutes: remaining,
          ordinary: {
            free_minutes: 60,
            planned_minutes: 0,
            blocks: [],
            catch_up: false,
            notes: [],
            mode: 'normal'
          },
          recovery: null
        }
      }))
      Object.defineProperty(window, 'jarvis', { configurable: true, value: { api: bridge } })
      render(
        <LocaleProvider locale={locale}>
          <RecoveryCard />
        </LocaleProvider>
      )
      const copy = PLANNER_MESSAGES[locale]
      fireEvent.change(screen.getByLabelText(copy.remainingMinutesToday), {
        target: { value: '60' }
      })
      fireEvent.click(screen.getByRole('button', { name: copy.previewRecovery }))
      expect(await screen.findByText(expected)).toBeInTheDocument()
      expect(screen.queryByText(/\bnull\b/)).not.toBeInTheDocument()
      expect(bridge).toHaveBeenCalledWith({
        method: 'POST',
        path: '/planner/recovery',
        body: { remaining_minutes: 60 }
      })
    }
  )
}
