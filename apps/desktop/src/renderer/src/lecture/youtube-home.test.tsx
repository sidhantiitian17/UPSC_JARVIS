import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { YouTubeHome } from './youtube-home'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))
import { api } from '../api/client'

const item = {
  video_id: 'abcdefghijk',
  title: '<b>Fundamental Rights</b> explained',
  channel: 'Study IQ',
  topic: 'Fundamental Rights',
  why: "Fundamental Rights is in today's plan"
}
const empty = { items: [], problem: null, prepared: false, auto: false }

function serve(replies: Record<string, unknown>, shorts = false): ReturnType<typeof vi.fn> {
  const open = vi.fn().mockResolvedValue({ locked: true })
  vi.stubGlobal('jarvis', { ext: { player: { open, shorts: async () => shorts } } })
  vi.mocked(api).mockImplementation(async (method, path) => {
    const reply = replies[`${method} ${path}`]
    if (reply instanceof Error || reply === undefined) throw reply ?? Error('missing')
    return reply as never
  })
  return open
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(api).mockReset()
})

/** The button waits for the saved feed before it can be pressed. */
async function readyButton(): Promise<HTMLElement> {
  const button = screen.getByRole('button', { name: "Prepare today's feed" })
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 10_000 })
  return button
}

it('shows each checked video with why it is there and opens it in the player', async () => {
  const open = serve({
    'GET /lecture-feed?shorts=false': { ...empty, prepared: true, items: [item] }
  })
  render(<YouTubeHome />)
  const button = await screen.findByRole('button', { name: /Fundamental Rights/ })
  expect(button).toHaveTextContent('<b>Fundamental Rights</b> explained')
  expect(screen.getByText(/is in today's plan/)).toBeVisible()
  fireEvent.click(button)
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'abcdefghijk'))
  expect(await screen.findByRole('status')).toHaveTextContent('Check relevance')
})

it('does not send anything until asked, then says why the feed is empty', async () => {
  serve(
    {
      'GET /lecture-feed?shorts=true': empty,
      'POST /lecture-feed': { ...empty, prepared: true, problem: 'Allow a channel first.' }
    },
    true
  )
  render(<YouTubeHome />)
  const prepare = await readyButton()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(prepare)
  expect(await screen.findByText('Allow a channel first.')).toBeVisible()
  expect(api).toHaveBeenCalledWith('POST', '/lecture-feed', { shorts: true })
})

it('prepares by itself once a day when the owner turned that on', async () => {
  serve({
    'GET /lecture-feed?shorts=false': { ...empty, auto: true },
    'POST /lecture-feed': { ...empty, auto: true, prepared: true, items: [item] }
  })
  render(<YouTubeHome />)
  expect(await screen.findByRole('button', { name: /Fundamental Rights/ })).toBeVisible()
})

it('does not repeat a try that already happened today, and can be turned off', async () => {
  serve({
    'GET /lecture-feed?shorts=false': {
      ...empty,
      auto: true,
      prepared: true,
      problem: 'None fits.'
    },
    'PUT /lecture-feed/auto': empty
  })
  render(<YouTubeHome />)
  expect(await screen.findByText('None fits.')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('checkbox', { name: /by itself/ }))
  await waitFor(() => expect(api).toHaveBeenCalledWith('PUT', '/lecture-feed/auto', { on: false }))
})

it('says so when the search fails and shows no video', async () => {
  serve({ 'GET /lecture-feed?shorts=false': empty })
  render(<YouTubeHome />)
  fireEvent.click(await readyButton())
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByRole('listitem')).toBeNull()
})

it('says everything that goes to YouTube and to the AI', async () => {
  serve({ 'GET /lecture-feed?shorts=false': empty })
  render(<YouTubeHome />)
  await readyButton()
  expect(screen.getByText(/^Preparing sends/)).toHaveTextContent(
    "Preparing sends today's study topics and your allowed channels to YouTube. Your Study AI gets each video's title and description together with the study topic it should fit."
  )
})
