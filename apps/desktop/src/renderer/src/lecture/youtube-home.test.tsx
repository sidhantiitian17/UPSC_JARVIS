import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { YouTubeHome } from './youtube-home'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))
import { ApiError, api } from '../api/client'

const item = {
  video_id: 'abcdefghijk',
  title: '<b>Fundamental Rights</b> explained',
  channel: 'Study IQ',
  topic: 'Fundamental Rights',
  why: "Fundamental Rights is in today's plan"
}
const empty = { items: [], problem: null, prepared: false, auto: false }

const search = vi.fn(async () => [
  { source: 'youtube', videoId: 'starter0001', title: 'Polity basics for UPSC' }
])

function serve(replies: Record<string, unknown>, shorts = false): ReturnType<typeof vi.fn> {
  const open = vi.fn().mockResolvedValue({ locked: true })
  search.mockClear()
  vi.stubGlobal('jarvis', { ext: { player: { open, search, shorts: async () => shorts } } })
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
  const button = await screen.findByRole(
    'button',
    { name: /Fundamental Rights/ },
    { timeout: 10_000 }
  )
  expect(button).toHaveTextContent('<b>Fundamental Rights</b> explained')
  expect(screen.getByText(/is in today's plan/)).toBeVisible()
  fireEvent.click(button)
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'abcdefghijk'))
  expect(await screen.findByRole('status')).toHaveTextContent(/lecture desk/)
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
  // The saved feed and the local allowed-source list; nothing goes to YouTube or an AI.
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  expect(search).not.toHaveBeenCalled()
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
  // No second prepare: only the saved feed and the local allowed-source list were read.
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  expect(api).not.toHaveBeenCalledWith('POST', '/lecture-feed', expect.anything())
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

it('explains a missing feed route instead of showing the raw Not Found', async () => {
  serve({ 'GET /lecture-feed?shorts=false': new ApiError(404, { detail: 'Not Found' }) })
  render(<YouTubeHome />)
  expect(await screen.findByRole('alert')).toHaveTextContent(/missing from this build/)
  expect(screen.queryByText('Not Found')).toBeNull()
})

it('says everything that goes to YouTube and to the AI', async () => {
  serve({ 'GET /lecture-feed?shorts=false': empty })
  render(<YouTubeHome />)
  await readyButton()
  expect(screen.getByText(/^Preparing sends/)).toHaveTextContent(
    "Preparing sends today's study topics and your allowed channels to YouTube. Your Study AI gets each video's title and description together with the study topic it should fit."
  )
})

it('offers a no-key starter search and labels its results unchecked', async () => {
  const open = serve({
    'GET /lecture-feed?shorts=false': {
      ...empty,
      prepared: true,
      problem: 'Add your YouTube search key in Study, Focused lecture feed, first.'
    },
    'GET /lectures/sources': []
  })
  render(<YouTubeHome />)
  fireEvent.click(await screen.findByRole('button', { name: 'Motivation' }))
  await waitFor(() =>
    expect(search).toHaveBeenCalledWith('youtube', 'UPSC motivation topper strategy')
  )
  expect(await screen.findByText(/Unchecked YouTube search result for Motivation/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /Polity basics/ }))
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'starter0001'))
})

it('suggests channels but allows one only when the owner chooses it', async () => {
  serve({
    'GET /lecture-feed?shorts=false': empty,
    'GET /lectures/sources': ['@DrishtiIASvideos'],
    'PUT /lectures/sources': ['@DrishtiIASvideos', '@StudyIQEducationLtd']
  })
  render(<YouTubeHome />)
  const allow = await screen.findByRole('button', { name: /Allow StudyIQ IAS/ })
  expect(screen.queryByRole('button', { name: /Allow Drishti IAS \(Hindi\)/ })).toBeNull()
  expect(api).not.toHaveBeenCalledWith('PUT', '/lectures/sources', expect.anything())
  fireEvent.click(allow)
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('PUT', '/lectures/sources', [
      '@DrishtiIASvideos',
      '@StudyIQEducationLtd'
    ])
  )
  expect(await screen.findByText(/is allowed now/)).toBeVisible()
})
