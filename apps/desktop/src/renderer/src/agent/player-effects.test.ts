import { expect, it, vi } from 'vitest'
import type { PlayerApi, PlayerResult, PlayerState } from '@jarvis/shared'
import { runPlayer, type PlayerReply } from './player-effects'

const song: PlayerResult = { source: 'music', videoId: 'songsongson', title: 'Raag Yaman' }
const talk: PlayerResult = { source: 'youtube', videoId: 'talktalktal', title: 'Federalism' }

/** Behaves like the real player: YouTube opens locked, music opens ready to play. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the mocks keep their own types
function fake(results: PlayerResult[] = [], start: PlayerState | null = null) {
  let state = start
  const set = (more: Partial<PlayerState>): PlayerState | null =>
    (state = state && { ...state, ...more })
  return {
    search: vi.fn<PlayerApi['search']>(async () => results),
    open: vi.fn<PlayerApi['open']>(async (source, videoId) => {
      const title = results.find((r) => r.videoId === videoId)?.title ?? videoId
      return (state = { source, videoId, title, playing: false, locked: source === 'youtube' })
    }),
    play: vi.fn(async () => set({ playing: !state?.locked })),
    pause: vi.fn(async () => set({ playing: false })),
    next: vi.fn(async () => set({ title: 'Next one' })),
    nowPlaying: vi.fn(async () => state)
  }
}
const run = (
  effect: Omit<Parameters<typeof runPlayer>[0], 'type'>,
  player: PlayerApi | undefined,
  found: PlayerResult[] = [],
  current = (): boolean => true
): Promise<PlayerReply> => runPlayer({ type: 'player', ...effect }, player, found, current)

it('searches and leaves the choice to the owner', async () => {
  const player = fake([talk])
  const reply = await run({ op: 'search', source: 'youtube', query: 'federalism' }, player)
  expect(reply.results).toEqual([talk])
  expect(player.search).toHaveBeenCalledWith('youtube', 'federalism')
  expect(player.open).not.toHaveBeenCalled()
})

it('opens the picked lecture still locked and never presses play', async () => {
  const player = fake([talk])
  const reply = await run({ op: 'open', pick: 1 }, player, [talk])
  expect(reply).toEqual({ text: expect.stringContaining('locked'), lecture: true })
  expect(player.play).not.toHaveBeenCalled()
  expect((await run({ op: 'open', pick: 2 }, player, [talk])).text).toContain('Search first')
})

it('plays a named song, or goes on with the music that is open', async () => {
  const player = fake([song])
  const music = { source: 'music' as const, query: 'raag yaman' }
  expect((await run({ op: 'start', ...music }, player)).text).toBe('Playing: Raag Yaman')
  await run({ op: 'pause' }, player)
  expect((await run({ op: 'music', ...music }, player)).text).toBe('Playing: Raag Yaman')
  expect(player.search).toHaveBeenCalledTimes(1)
  expect((await run({ op: 'next' }, player)).text).toContain('Next one')
  expect((await run({ op: 'now' }, player)).text).toContain('Next one')
})

it('looks for music when only a lecture is open', async () => {
  const player = fake([song], { ...talk, playing: false, locked: true })
  await run({ op: 'music', source: 'music', query: 'calm' }, player)
  expect(player.open).toHaveBeenCalledWith('music', song.videoId)
})

it('starts nothing after the agent was stopped', async () => {
  const player = fake([song])
  await run({ op: 'start', source: 'music', query: 'x' }, player, [], () => false)
  expect(player.open).not.toHaveBeenCalled()
})

it('says so when there is no player, no result or an error', async () => {
  expect((await run({ op: 'play' }, undefined)).text).toContain('unavailable')
  expect((await run({ op: 'play' }, fake())).text).toContain('Nothing is open')
  const player = fake()
  expect((await run({ op: 'start', source: 'music', query: 'x' }, player)).text).toContain(
    'No playable'
  )
  player.search.mockRejectedValue(new Error('offline'))
  expect((await run({ op: 'search', source: 'music', query: 'x' }, player)).text).toContain(
    'Try again'
  )
})

it('does not move a lecture on to another video', async () => {
  const player = fake([], { ...talk, playing: true, locked: false })
  expect((await run({ op: 'next' }, player)).text).toContain('stay on the video you chose')
  expect(player.next).not.toHaveBeenCalled()
})
