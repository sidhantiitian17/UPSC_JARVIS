import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { InterviewRoom, type Signal } from './room'

const stage = vi.hoisted(() => ({
  say: vi.fn(),
  listen: vi.fn(),
  speaking: vi.fn(() => null),
  at: vi.fn(() => null),
  resize: vi.fn(),
  destroy: vi.fn()
}))
const looks = vi.hoisted(() => ({ lifelike: vi.fn(), drawn: vi.fn() }))
vi.mock('./lifelike-stage', () => ({ createLifelikeStage: looks.lifelike }))
vi.mock('./stage', () => ({ createStage: looks.drawn }))

const quiet: Signal = { seq: 0, member: null, question: '', age_ms: 0, over: false, problem: null }
const asks = (changed: Partial<Signal>): Signal => ({
  ...quiet,
  seq: 1,
  member: 'w1',
  question: 'Why is the Gram Sabha weak in your district?',
  ...changed
})
beforeEach(() => {
  vi.clearAllMocks()
  looks.lifelike.mockResolvedValue(stage)
  looks.drawn.mockResolvedValue(stage)
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function open(signals: (Signal | Error)[]): Promise<{
  ask: ReturnType<typeof vi.fn>
  leave: ReturnType<typeof vi.fn>
  tick: (ms?: number) => Promise<void>
  view: ReturnType<typeof render>
}> {
  let last: Signal | Error = quiet
  const ask = vi.fn(async () => {
    last = signals.shift() ?? last
    if (last instanceof Error) throw last
    return last
  })
  const leave = vi.fn()
  const view = render(<InterviewRoom ask={ask} onLeave={leave} />)
  const tick = (ms = 1000): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  await tick(0)
  return { ask, leave, tick, view }
}

it('lets only the member who asks speak, and shows the question', async () => {
  const { tick } = await open([asks({ age_ms: 400 })])
  expect(stage.say).toHaveBeenCalledExactlyOnceWith(
    'w1',
    expect.stringMatching(/^Why is the Gram Sabha weak in your district\?/),
    { ago: 0.4 }
  )
  expect(screen.getByRole('status')).toHaveTextContent('Member 1 is asking')
  expect(screen.getByText(/Why is the Gram Sabha weak/)).toBeInTheDocument()
  await tick()
  expect(stage.say).toHaveBeenCalledTimes(1) // the same question is not asked twice
  await tick(6000)
  expect(screen.getByRole('status')).toHaveTextContent('The panel is listening')
  expect(screen.getByText(/Why is the Gram Sabha weak/)).toBeInTheDocument()
})

it.each([
  ['old', asks({ age_ms: 60_000 })],
  ['missing', { ...quiet, problem: 'Your interview server cannot be reached.' }],
  ['broken', new Error('no service')]
])('shows the panel listening when the signal is %s', async (_, signal) => {
  const { tick } = await open([signal])
  await tick()
  expect(stage.say).not.toHaveBeenCalled()
  expect(screen.getByRole('status')).toHaveTextContent(/listening/)
})

it('stops the lips when the candidate answers, and when the line is lost while someone asks', async () => {
  const { tick } = await open([
    asks({}),
    { ...quiet, seq: 2 },
    asks({ seq: 3, member: 'm3' }),
    new Error()
  ])
  await tick()
  expect(stage.listen).toHaveBeenCalledTimes(1)
  await tick()
  expect(stage.say).toHaveBeenLastCalledWith('m3', expect.any(String), { ago: 0 })
  await tick()
  expect(stage.listen).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('status')).toHaveTextContent(/listening/)
})

it('moves the lips for a short line that is seen late', async () => {
  await open([asks({ member: 'chair', question: 'Namaste.', age_ms: 2500 })])
  expect(stage.say).toHaveBeenCalledExactlyOnceWith('chair', expect.any(String), { ago: 2.5 })
  expect(screen.getByRole('status')).toHaveTextContent('Chairperson is asking')
})

it('keeps them moving for a welcome that is not in the text, and then stops by itself', async () => {
  const line = asks({ member: 'chair', question: 'Apna parichay dijiye.', age_ms: 800 })
  const { tick } = await open([line])
  await tick(5000)
  expect(stage.listen).not.toHaveBeenCalled()
  expect(screen.getByRole('status')).toHaveTextContent('Chairperson is asking')
  await tick(3000)
  expect(stage.listen).toHaveBeenCalledOnce()
  expect(screen.getByRole('status')).toHaveTextContent(/listening/)
})

it.each([
  ['the candidate answers', { ...quiet, seq: 2 }],
  ['the interview is over', { ...quiet, seq: 1, over: true }]
])('stops them at once when %s', async (_, signal) => {
  const { tick } = await open([asks({ question: 'Namaste.' }), signal])
  await tick()
  expect(stage.listen).toHaveBeenCalledOnce()
})

it('goes on with the same question after one lost signal', async () => {
  const { tick } = await open([
    asks({}),
    { ...quiet, problem: 'The last signal was unusable.' },
    asks({ age_ms: 2000 }),
    asks({ age_ms: 3000 })
  ])
  await tick()
  expect(screen.getByRole('status')).toHaveTextContent(/listening/)
  await tick()
  expect(stage.say).toHaveBeenLastCalledWith('w1', expect.any(String), { ago: 2 })
  expect(screen.getByRole('status')).toHaveTextContent('Member 1 is asking')
  await tick()
  expect(stage.say).toHaveBeenCalledTimes(2)
})

it('asks nothing more after it is over or left', async () => {
  const over = await open([{ ...quiet, over: true }])
  expect(screen.getByRole('status')).toHaveTextContent('The interview is over')
  const count = over.ask.mock.calls.length
  await over.tick(5000)
  expect(over.ask).toHaveBeenCalledTimes(count)
  cleanup()
  const left = await open([])
  left.view.unmount()
  const before = left.ask.mock.calls.length
  await left.tick(5000)
  expect(left.ask).toHaveBeenCalledTimes(before)
  expect(stage.destroy).toHaveBeenCalled()
})

it('never sends two questions to the service at once', async () => {
  const ask = vi.fn(() => new Promise<Signal>(() => undefined))
  render(<InterviewRoom ask={ask} onLeave={vi.fn()} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9000)
  })
  expect(ask).toHaveBeenCalledTimes(1)
})

it('can hide the words, says that the microphone is not used, and leaves', async () => {
  const { leave } = await open([asks({})])
  expect(screen.getByText(/Why is the Gram Sabha weak/).className).toContain('bg-black/70')
  fireEvent.click(screen.getByRole('button', { name: 'Hide captions' }))
  expect(screen.queryByText(/Why is the Gram Sabha weak/)).toBeNull()
  expect(screen.getByText(/does not use your microphone/i)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Leave/ }))
  expect(leave).toHaveBeenCalled()
})

it('says that the lifelike people are made by AI', async () => {
  await open([quiet])
  expect(looks.lifelike).toHaveBeenCalledOnce()
  expect(looks.drawn).not.toHaveBeenCalled()
  expect(screen.getByText(/invented and made by AI/)).toBeInTheDocument()
})

it('draws the panel where the PC has no 3D, and still follows the call', async () => {
  looks.lifelike.mockRejectedValue(new Error('no 3D'))
  const { tick } = await open([asks({})])
  await tick(0)
  expect(looks.drawn).toHaveBeenCalledOnce()
  expect(stage.say).toHaveBeenCalledOnce()
  expect(screen.getByText('Member 1 is asking')).toBeInTheDocument()
  expect(screen.queryByText(/made by AI/)).toBeNull()
})

it('changes to the drawn panel when the graphics driver takes 3D away', async () => {
  const { tick, ask } = await open([asks({})])
  const lost = looks.lifelike.mock.calls[0][3] as () => void
  await act(async () => lost())
  await tick(0)
  expect(stage.destroy).toHaveBeenCalledOnce()
  expect(looks.drawn).toHaveBeenCalledOnce()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(stage.say).toHaveBeenCalledTimes(2)
})
