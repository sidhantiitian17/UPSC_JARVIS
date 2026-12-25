import { expectTypeOf, it } from 'vitest'
import type { PlayerApi, PlayerState, PlayerResult } from '@jarvis/shared'

it('shares typed bot and desktop commands', () => {
  expectTypeOf<PlayerApi['search']>().returns.toEqualTypeOf<Promise<PlayerResult[]>>()
  expectTypeOf<
    PlayerApi['open' | 'play' | 'pause' | 'next' | 'nowPlaying']
  >().returns.toEqualTypeOf<Promise<PlayerState | null>>()
})
