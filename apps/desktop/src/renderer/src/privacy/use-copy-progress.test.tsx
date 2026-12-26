import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { useCopyProgress } from './use-copy-progress'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('translates the last copy progress without restarting its exact one-second polling', async () => {
  vi.useFakeTimers()
  const status = vi.fn(async () => ({ job: { done: 1024, total: 2048 } }))
  vi.stubGlobal('jarvis', { ext: { 'study-profile': { status } } })
  function Probe({ active }: { active: boolean }): React.JSX.Element {
    return <p>{useCopyProgress(active)}</p>
  }
  const show = (locale: 'en' | 'hi', active = true): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <Probe active={active} />
    </LocaleProvider>
  )
  const view = render(show('en'))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText('Copying files: 1 KB of 2 KB…')).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(500))
  view.rerender(show('hi'))
  expect(screen.getByText('फ़ाइलें कॉपी हो रही हैं: 2 KB में से 1 KB…')).toBeInTheDocument()
  expect(status).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(status).toHaveBeenCalledTimes(2)
  expect(status).toHaveBeenLastCalledWith()
  view.rerender(show('en'))
  expect(screen.getByText('Copying files: 1 KB of 2 KB…')).toBeInTheDocument()
  view.rerender(show('en', false))
  expect(screen.queryByText(/Copying files/)).not.toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(status).toHaveBeenCalledTimes(2)
})
