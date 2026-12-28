import type { PlayerApi, PlayerResult, PlayerState, components } from '@jarvis/shared'

type Effect = components['schemas']['Effect']

export type PlayerReply = {
  text: string
  results?: PlayerResult[]
  /** A lecture was opened: show its tab, where the lecture desk can approve it. */
  lecture?: boolean
}

function describe(state: PlayerState | null): string {
  if (!state) return 'Nothing is open in the player.'
  if (state.locked) return `“${state.title}” is locked. Check relevance in the lecture desk.`
  return `${state.playing ? 'Playing' : 'Paused'}: ${state.title}`
}

/** Runs one step the agent asked for. Never throws, and never unlocks a lecture. */
export async function runPlayer(
  effect: Effect,
  player: PlayerApi | undefined,
  found: PlayerResult[],
  current: () => boolean
): Promise<PlayerReply> {
  if (!player) return { text: 'The player is unavailable.' }

  async function open(result: Pick<PlayerResult, 'source' | 'videoId'>): Promise<PlayerReply> {
    const state = await player!.open(result.source, result.videoId)
    if (!state)
      return {
        text: 'That did not open. It may be a Short, which your setting keeps out. Try another one.'
      }
    if (result.source === 'youtube') return { text: describe(state), lecture: true }
    if (!current()) return { text: '' }
    return { text: describe(state.playing ? state : await player!.play()) }
  }

  try {
    const { op, source, query } = effect
    if (op === 'next' && (await player.nowPlaying())?.source === 'youtube')
      return { text: 'Lectures stay on the video you chose. Pick the next one yourself.' }
    if (op === 'play' || op === 'pause' || op === 'next')
      return { text: describe(await player[op]()) }
    if (op === 'now') return { text: describe(await player.nowPlaying()) }
    if (op === 'open') {
      if (source && effect.video_id) return await open({ source, videoId: effect.video_id })
      const picked = found[(effect.pick ?? 0) - 1]
      return picked ? await open(picked) : { text: 'There is no such result. Search first.' }
    }
    if (op === 'music' && (await player.nowPlaying())?.source === 'music')
      return { text: describe(await player.play()) }
    if (!source || !query) return { text: 'The player could not do that.' }
    const results = await player.search(source, query)
    if (!results.length) return { text: 'No playable results. Try other words.' }
    if (op === 'search') return { text: 'Pick one to open:', results }
    return current() ? await open(results[0]) : { text: '' }
  } catch {
    return { text: 'The player could not do that. Try again.' }
  }
}
