import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

  it('renders PlanCard, HorizonCard, RecoveryCard, CatchUpGate, and StudyWindows in Hindi', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ catch_up: null, catch_up_due: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
    )
    renderHindi(
      <>
        <PlanCard />
        <HorizonCard />
        <RecoveryCard />
        <CatchUpGate
          gate={{ status: 'due', route: 'review', done_count: 0, needed: 3 }}
          onChange={() => undefined}
        />
        <StudyWindows disabled={false} onSaved={() => undefined} />
      </>
    )
    expect(screen.getByRole('button', { name: PLANNER_MESSAGES.hi.horizonToggle })).toBeTruthy()
    expect(screen.getByText(PLANNER_MESSAGES.hi.recoveryHeading)).toBeTruthy()
    expect(screen.getByRole('button', { name: PLANNER_MESSAGES.hi.startCatchUp })).toBeTruthy()
    expect(
      screen.getAllByRole('button', { name: PLANNER_MESSAGES.hi.myStudyHours }).length
    ).toBeGreaterThan(0)
  })
})
