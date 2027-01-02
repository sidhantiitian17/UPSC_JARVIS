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
  {
    source: 'youtube',
    videoId: 'starter0001',
    title: 'Polity basics for UPSC',
    channel: 'Study Channel',
    duration: '42:10'
  },
  {
    source: 'youtube',
    videoId: 'prank000001',
    title: 'UPSC topper comedy roast',
    duration: '9:01'
  },
  { source: 'youtube', videoId: 'short000001', title: 'UPSC Polity revision', duration: '1:30' }
])

function serve(replies: Record<string, unknown>, shorts = false): ReturnType<typeof vi.fn> {
  const open = vi.fn().mockResolvedValue({ locked: false, playing: true })
  search.mockClear()
  vi.stubGlobal('jarvis', { ext: { player: { open, search, shorts: async () => shorts } } })
  vi.mocked(api).mockImplementation(async (method, path) => {
    const reply = replies[`${method} ${path}`] ?? replies[`${method} ${String(path).split('?')[0]}`]
    if (reply instanceof Error || reply === undefined) throw reply ?? Error('missing')
    return reply as never
  })
  return open
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(api).mockReset()
})

it('fills the grid on open with no key, keeping junk and Shorts-length videos out', async () => {
  const open = serve({
    'GET /lecture-feed': {
      ...empty,
      prepared: true,
      problem: 'Add your YouTube search key in Study, Focused lecture feed, first.'
    },
    'GET /lectures/sources': []
  })
  render(<YouTubeHome />)
  const card = await screen.findByRole(
    'button',
    { name: /Polity basics for UPSC/ },
    { timeout: 5000 }
  )
  expect(screen.queryByText(/Add your YouTube search key/)).toBeNull()
  expect(screen.queryByText(/comedy roast/)).toBeNull()
  expect(screen.queryByText(/Polity revision/)).toBeNull()
  expect(search).toHaveBeenCalledWith('youtube', 'Indian Polity UPSC lecture')
  fireEvent.click(card)
  // The click is the owner's approval: it plays at once, no locked blank player.
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'starter0001', true))
})

it('shows each checked video with why it is there, on top of the grid', async () => {
  const open = serve({
    'GET /lecture-feed': { ...empty, prepared: true, items: [item] },
    'GET /lectures/sources': []
  })
  render(<YouTubeHome />)
  const button = await screen.findByRole('button', { name: /Fundamental Rights/ })
  expect(button).toHaveTextContent('<b>Fundamental Rights</b> explained')
  expect(screen.getByText(/is in today's plan/)).toBeVisible()
  fireEvent.click(button)
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'abcdefghijk', true))
})

it('does not prepare the checked feed until asked, then says why it is empty', async () => {
  serve(
    {
      'GET /lecture-feed': empty,
      'GET /lectures/sources': [],
      'POST /lecture-feed': { ...empty, prepared: true, problem: 'Allow a channel first.' }
    },
    true
  )
  render(<YouTubeHome />)
  await screen.findByRole('button', { name: /Polity basics/ })
  expect(api).not.toHaveBeenCalledWith('POST', '/lecture-feed', expect.anything())
  fireEvent.click(screen.getByRole('button', { name: 'Prepare checked feed' }))
  await waitFor(() => expect(api).toHaveBeenCalledWith('POST', '/lecture-feed', { shorts: true }))
})

it('prepares the checked feed by itself once a day when the owner turned that on', async () => {
  serve({
    'GET /lecture-feed': { ...empty, auto: true },
    'GET /lectures/sources': [],
    'POST /lecture-feed': { ...empty, auto: true, prepared: true, items: [item] }
  })
  render(<YouTubeHome />)
  expect(await screen.findByRole('button', { name: /Fundamental Rights/ })).toBeVisible()
})

it('does not repeat a checked try that already happened today, and can be turned off', async () => {
  serve({
    'GET /lecture-feed': { ...empty, auto: true, prepared: true, problem: 'None fits.' },
    'GET /lectures/sources': [],
    'PUT /lecture-feed/auto': empty
  })
  render(<YouTubeHome />)
  expect(await screen.findByText('None fits.')).toBeVisible()
  expect(api).not.toHaveBeenCalledWith('POST', '/lecture-feed', expect.anything())
  fireEvent.click(screen.getByRole('checkbox', { name: /by itself/ }))
  await waitFor(() => expect(api).toHaveBeenCalledWith('PUT', '/lecture-feed/auto', { on: false }))
})

it('still fills the grid when the checked feed route is missing from the build', async () => {
  serve({
    'GET /lecture-feed': new ApiError(404, { detail: 'Not Found' }),
    'GET /lectures/sources': []
  })
  render(<YouTubeHome />)
  expect(await screen.findByRole('button', { name: /Polity basics/ })).toBeVisible()
  expect(screen.getByText(/checked feed is missing from this build/)).toBeVisible()
  expect(screen.queryByText('Not Found')).toBeNull()
})

it('says what opening YouTube and preparing the checked feed send', async () => {
  serve({ 'GET /lecture-feed': empty, 'GET /lectures/sources': [] })
  render(<YouTubeHome />)
  await screen.findByRole('button', { name: /Polity basics/ })
  expect(screen.getByText(/^Opening YouTube searches/)).toHaveTextContent(
    "Preparing the checked feed is optional: it sends today's study topics and your allowed channels to YouTube, and your Study AI gets each video's title and description together with the study topic it should fit."
  )
})

it('searches a topic chip and opens its video to play', async () => {
  const open = serve({
    'GET /lecture-feed': empty,
    'GET /lectures/sources': []
  })
  render(<YouTubeHome />)
  await screen.findByRole('button', { name: /Polity basics/ })
  fireEvent.click(screen.getByRole('button', { name: 'Motivation' }))
  await waitFor(() =>
    expect(search).toHaveBeenCalledWith('youtube', 'UPSC motivation topper strategy')
  )
  fireEvent.click(await screen.findByRole('button', { name: /Polity basics/ }))
  await waitFor(() => expect(open).toHaveBeenCalledWith('youtube', 'starter0001', true))
})

it('says plainly when a video does not open, with no raw error', async () => {
  const open = serve({ 'GET /lecture-feed': empty, 'GET /lectures/sources': [] })
  open.mockResolvedValue(null)
  render(<YouTubeHome />)
  fireEvent.click(await screen.findByRole('button', { name: /Polity basics/ }))
  expect(await screen.findByRole('status')).toHaveTextContent(/did not open/)
  expect(screen.queryByText(/ERR_FAILED/)).toBeNull()
})

it('suggests channels but allows one only when the owner chooses it', async () => {
  serve({
    'GET /lecture-feed': empty,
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

it('lets the Antigravity brain drop a video the title check kept', async () => {
  serve({
    'GET /lecture-feed': { ...empty, prepared: true },
    'GET /lectures/sources': [],
    'POST /lectures/relevance': { checked: true, relevant_ids: [], label: 'Powered by Antigravity' }
  })
  render(<YouTubeHome />)
  // Brain said none teach: the kept card goes, and the label says who checked.
  expect(await screen.findByText(/Relevance checked by Antigravity/)).toBeVisible()
  // An emptied grid says so; it never sits blank with no explanation.
  expect(screen.getByText(/No clear study or motivation video came back/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Polity basics for UPSC/ })).toBeNull()
  expect(api).toHaveBeenCalledWith(
    'POST',
    '/lectures/relevance',
    expect.objectContaining({
      items: expect.arrayContaining([expect.objectContaining({ video_id: 'starter0001' })])
    })
  )
})

it('falls back to the channel initial when a thumbnail cannot load', async () => {
  serve({ 'GET /lecture-feed': empty, 'GET /lectures/sources': [] })
  const { container } = render(<YouTubeHome />)
  await screen.findByRole('button', { name: /Polity basics/ }, { timeout: 5000 })
  const img = container.querySelector('img')
  expect(img).not.toBeNull()
  fireEvent.error(img!)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('S')).toBeVisible()
})
