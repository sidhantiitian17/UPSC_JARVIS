import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { LocaleProvider } from './locale-context'
import { ModCommandBar } from '../mods/mod-command-bar'
import { ModsPanel } from '../mods/mods-panel'
import { CatchUpGate } from '../planner/catch-up-gate'
import { HorizonCard } from '../planner/horizon-card'
import { PlanCard } from '../planner/plan-card'
import { RecoveryCard } from '../planner/recovery-card'
import { StudyWindows } from '../planner/study-windows'
import { MODS_MESSAGES } from './screens/mods'
import { PLANNER_MESSAGES } from './screens/planner'

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'jarvis')
  vi.restoreAllMocks()
})

function renderHindi(ui: React.ReactNode): ReturnType<typeof render> {
  return render(<LocaleProvider locale="hi">{ui}</LocaleProvider>)
}

describe('Hindi UI Wave 2 screen rendering (M16.4)', () => {
  it('renders ModsPanel in Hindi', () => {
    renderHindi(<ModsPanel />)
    expect(screen.getByText(MODS_MESSAGES.hi.headingMods)).toBeTruthy()
    expect(screen.getByRole('button', { name: MODS_MESSAGES.hi.openMods })).toBeTruthy()
  })

  it('renders ModCommandBar in Hindi when empty', () => {
    renderHindi(<ModCommandBar onClose={() => undefined} />)
    expect(screen.getByRole('dialog', { name: MODS_MESSAGES.hi.cmdBarAria })).toBeTruthy()
    expect(screen.getByText(MODS_MESSAGES.hi.cmdBarEmpty)).toBeTruthy()
  })

  it('renders PlanCard, HorizonCard, RecoveryCard, CatchUpGate, and StudyWindows in Hindi', async () => {
    const status: components['schemas']['StatusOut'] = {
      catch_up: null,
      catch_up_due: false,
      committed_today: null,
      yesterday: null
    }
    const bridge = vi.fn(async ({ method, path }: Parameters<typeof window.jarvis.api>[0]) => {
      if (method === 'GET' && path === '/planner/status') return { status: 200, body: status }
      return { status: 404, body: null }
    })
    Object.defineProperty(window, 'jarvis', { configurable: true, value: { api: bridge } })
    renderHindi(
      <>
        <PlanCard />
        <HorizonCard />
        <RecoveryCard />
        <CatchUpGate
          gate={{
            status: 'due',
            route: 'review',
            done_count: 0,
            needed: 3,
            missed_day: '2026-12-24'
          }}
          onChange={() => undefined}
        />
        <StudyWindows disabled={false} onSaved={() => undefined} />
      </>
    )
    await waitFor(() =>
      expect(bridge).toHaveBeenCalledWith({
        method: 'GET',
        path: '/planner/status',
        body: undefined
      })
    )
    expect(screen.getByRole('button', { name: PLANNER_MESSAGES.hi.horizonToggle })).toBeTruthy()
    expect(screen.getByText(PLANNER_MESSAGES.hi.recoveryHeading)).toBeTruthy()
    expect(screen.getByRole('button', { name: PLANNER_MESSAGES.hi.startCatchUp })).toBeTruthy()
    expect(
      screen.getAllByRole('button', { name: PLANNER_MESSAGES.hi.myStudyHours }).length
    ).toBeGreaterThan(0)
  })
})

it('re-renders core Mods and planner exact labels across English → Hindi → English', () => {
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <ModsPanel />
      <HorizonCard />
      <RecoveryCard />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  expect(screen.getByRole('button', { name: 'Open experience mods' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Exam horizon preview' })).toBeInTheDocument()
  view.rerender(draw('hi'))
  expect(screen.getByRole('button', { name: 'मॉड्स खोलें' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'परीक्षा अवधि पूर्वावलोकन' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Open experience mods' })).not.toBeInTheDocument()
  view.rerender(draw('en'))
  expect(screen.getByRole('button', { name: 'Open experience mods' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Exam horizon preview' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'मॉड्स खोलें' })).not.toBeInTheDocument()
})

it.each(['en', 'hi'] as const)(
  'does not turn unknown catch-up or exam counts into zero in %s',
  async (locale) => {
    const status: components['schemas']['StatusOut'] = {
      catch_up: {
        missed_day: '2026-12-24',
        status: 'started',
        route: 'review',
        needed: null,
        done_count: 1
      },
      catch_up_due: true,
      committed_today: null,
      yesterday: null,
      last_60: {
        active: true,
        days_left: null,
        exam_date: null,
        in_last_60: true,
        overridden_today: false
      }
    }
    const bridge = vi.fn(async ({ method, path }: Parameters<typeof window.jarvis.api>[0]) => {
      if (method === 'GET' && path === '/planner/status') return { status: 200, body: status }
      return { status: 404, body: null }
    })
    Object.defineProperty(window, 'jarvis', { configurable: true, value: { api: bridge } })
    render(
      <LocaleProvider locale={locale}>
        <PlanCard />
      </LocaleProvider>
    )
    expect(
      await screen.findByText(
        locale === 'en'
          ? 'Catch-up gate: 1 recall cards answered; target unknown.'
          : 'कैच-अप गेट: 1 रिकॉल कार्ड पूरे हुए; लक्ष्य अज्ञात है।'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        locale === 'en'
          ? 'Days until your exam are unknown. Today’s plan has revision and tests only.'
          : 'परीक्षा में शेष दिनों की संख्या अज्ञात है। आज की योजना में केवल रिवीज़न और टेस्ट हैं।'
      )
    ).toBeInTheDocument()
    expect(bridge.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
  }
)
