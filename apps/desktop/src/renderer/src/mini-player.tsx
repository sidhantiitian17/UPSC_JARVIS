import { useEffect, useState } from 'react'
import type { PlayerState } from '@jarvis/shared'
import { Button } from './components/ui/button'

export function MiniPlayer(): React.JSX.Element | null {
  const api = window.jarvis?.ext?.player
  const [track, setTrack] = useState<PlayerState | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!api) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh(): Promise<void> {
      const state = await api?.nowPlaying().catch(() => undefined)
      if (stopped) return
      if (state !== undefined) setTrack(state)
      timer = setTimeout(refresh, 1000)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [api])
  if (!track || !api) return null
  async function send(action: 'play' | 'pause' | 'next' | 'stop'): Promise<void> {
    if (!api) return
    try {
      setError('')
      setTrack((await api[action]()) || null)
    } catch {
      setError('Control unavailable. Try again.')
    }
  }
  return (
    <section
      aria-label="Mini player"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2 text-sm"
    >
      <strong className="min-w-24 flex-1 truncate">{track.title || track.videoId}</strong>
      {track.locked && <span>Approve in Focus Browser · YouTube</span>}
      {error && <span role="alert">{error}</span>}
      <Button disabled={track.locked} onClick={() => void send(track.playing ? 'pause' : 'play')}>
        {track.playing ? 'Pause' : 'Play'}
      </Button>
      <Button disabled={track.locked} onClick={() => void send('next')}>
        Next
      </Button>
      <Button onClick={() => void send('stop')}>Stop</Button>
    </section>
  )
}
