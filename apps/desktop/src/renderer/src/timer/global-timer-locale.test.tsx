import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { LocaleProvider } from '../i18n/locale-context'
import { ErrorBoundary } from '../components/error-boundary'
import { OfflineBanner } from '../components/offline-banner'
import { SidecarStatus } from '../components/sidecar-status'
import { TimerChip } from './timer-chip'
import { BreakControls } from './break-controls'
import { BreakAfterGate } from './break-after-gate'
import { BreakReminders } from './break-reminders'
import { TimerContext, type TimerApi } from './timer-context'
import { start, IDLE } from './timer-machine'

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'jarvis')
})
const timer = (state: TimerApi['state'] = IDLE): TimerApi => ({
  state,
  clock: '31:05',
  focusedSeconds: 0,
  minutes: { focus: 50, break: 10 },
  startFocus: vi.fn(),
  startBreak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn()
})

it('keeps offline and sidecar checks stable when en switches to hi and back', async () => {
  const api = vi.fn(async () => ({ status: 200, body: { offline: true } }))
  const status = vi.fn(async () => ({ ready: false, error: 'raw original uv error' }))
  Object.assign(window, { jarvis: { api, status } })
  const panel = (
    <MemoryRouter>
      <OfflineBanner />
      <SidecarStatus />
    </MemoryRouter>
  )
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await screen.findByText('Offline.')
  await screen.findByRole('alert')
  const count = api.mock.calls.length
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByText('ऑफ़लाइन।')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('raw original uv error')
  expect(screen.getByRole('link', { name: 'सेटिंग्स खोलें' })).toBeInTheDocument()
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText('Offline.')).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(count)
  expect(status).toHaveBeenCalledTimes(1)
})

it('changes crash fallback text without retry or re-recording the error', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const record = vi.fn().mockResolvedValue(undefined)
  Object.assign(window, { jarvis: { ext: { 'crash-recovery': { record } } } })
  function Broken(): never {
    throw Error('raw original crash')
  }
  const panel = (
    <ErrorBoundary name="example" scope="slot">
      <Broken />
    </ErrorBoundary>
  )
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'फिर कोशिश करें' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('example')
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(record).toHaveBeenCalledTimes(1)
})

it('changes countdown labels without pausing, starting or ending a timer', () => {
  const value = timer(start('break', 600000, 0))
  const panel = (
    <TimerContext.Provider value={value}>
      <TimerChip />
      <BreakAfterGate gateRevision={1} restudy={false} />
    </TimerContext.Provider>
  )
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'Pause timer' })).toBeInTheDocument()
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('timer')).toHaveTextContent('31:05')
  expect(screen.getByRole('button', { name: 'टाइमर रोकें' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'ब्रेक छोड़ें' })).toBeInTheDocument()
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(value.pause).not.toHaveBeenCalled()
  expect(value.stop).not.toHaveBeenCalled()
  expect(value.startBreak).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Pause timer' }))
  expect(value.pause).toHaveBeenCalledOnce()
})

it('translates reminder settings without saving until the user chooses', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: { eye: true, stretch: false, water: false }
  }))
  Object.assign(window, { jarvis: { api } })
  const value = timer()
  const panel = (
    <TimerContext.Provider value={value}>
      <BreakControls />
    </TimerContext.Provider>
  )
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await screen.findByRole('checkbox', { name: 'Water' })
  const count = api.mock.calls.length
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('checkbox', { name: 'पानी' })).not.toBeChecked()
  expect(screen.getByRole('button', { name: '10 मिनट का ब्रेक लें' })).toBeInTheDocument()
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(api).toHaveBeenCalledTimes(count)
  fireEvent.click(screen.getByRole('button', { name: 'Take a 10-minute break' }))
  expect(value.startBreak).toHaveBeenCalledOnce()
})

it('existing due reminder changes language without a new preference fetch', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: { eye: true, stretch: false, water: false }
  }))
  Object.assign(window, { jarvis: { api } })
  const value = { ...timer(start('focus', 3000000, 0)), focusedSeconds: 1200 }
  const panel = (
    <TimerContext.Provider value={value}>
      <BreakReminders gateOpen={false} />
    </TimerContext.Provider>
  )
  const view = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await act(async () => {})
  expect(screen.getByRole('status')).toHaveTextContent('20-20-20')
  const count = api.mock.calls.length
  view.rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('button', { name: 'रिमाइंडर हटाएँ' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('20 फ़ीट')
  view.rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(api).toHaveBeenCalledTimes(count)
  expect(screen.getByRole('status')).toHaveTextContent('20 feet')
})
