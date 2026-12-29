import { useCallback, useEffect, useState } from 'react'
import type { DesktopPlayerApi, components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useBrowserCopy } from '../i18n/screens/browser-lecture'

type Feed = components['schemas']['Feed']

export function YouTubeHome(): React.JSX.Element {
  const t = useBrowserCopy()
  const player = window.jarvis?.ext?.player
  return (
    <section aria-label={t('jarvisFeed')} className="grid gap-2">
      {player && <PreparedFeed player={player} />}
    </section>
  )
}

function problem(error: unknown): string {
  const detail = error instanceof ApiError && (error.body as { detail?: unknown } | null)?.detail
  return typeof detail === 'string' ? detail : 'The feed is unavailable. Try again.'
}

/** Only videos the app checked. YouTube's own home and suggestions are never shown. */
function PreparedFeed({ player }: { player: DesktopPlayerApi }): React.JSX.Element {
  const [feed, setFeed] = useState<Feed | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const work = useCallback(async (job: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await job()
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy(false)
    }
  }, [])
  const prepare = useCallback(async (): Promise<void> => {
    const shorts = await player.shorts()
    setFeed(await api<Feed>('POST', '/lecture-feed', { shorts }))
  }, [player])

  useEffect(() => {
    let left = false
    const id = setTimeout(
      () =>
        void work(async () => {
          const saved = await api<Feed>('GET', `/lecture-feed?shorts=${await player.shorts()}`)
          if (left) return
          setFeed(saved)
          if (saved.auto && !saved.prepared) await prepare()
        }),
      0
    )
    return () => {
      left = true
      clearTimeout(id)
    }
  }, [player, prepare, work])

  async function open(videoId: string): Promise<void> {
    await work(async () => {
      const state = await player.open('youtube', videoId)
      setStatus(
        !state
          ? 'This video did not open. It may be a Short, which your setting keeps out.'
          : state.locked
            ? 'Check relevance in the lecture desk.'
            : ''
      )
    })
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">For today&apos;s study</h2>
        <Button disabled={busy} onClick={() => void work(prepare)}>
          {feed?.prepared ? 'Prepare again' : "Prepare today's feed"}
        </Button>
        <label className="inline-flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={feed?.auto ?? false}
            disabled={busy || !feed}
            onChange={(e) => {
              const on = e.target.checked
              void work(async () => {
                const { auto } = await api<Feed>('PUT', '/lecture-feed/auto', { on })
                setFeed((now) => now && { ...now, auto })
              })
            }}
          />
          Prepare by itself once a day
        </label>
      </div>
      <p className="text-xs text-muted">
        Preparing sends today&apos;s study topics and your allowed channels to YouTube. Your Study
        AI gets each video&apos;s title and description together with the study topic it should fit.
      </p>
      {error && <p role="alert">{error}</p>}
      {(busy || status) && <p role="status">{busy ? 'Working…' : status}</p>}
      {feed?.problem && <p className="text-sm">{feed.problem}</p>}
      {feed && feed.items.length > 0 && (
        <ul className="grid gap-2">
          {feed.items.map((item) => (
            <li key={item.video_id} className="rounded-lg border border-line p-2 text-sm">
              <Button
                variant="ghost"
                className="h-auto justify-start text-left"
                disabled={busy}
                onClick={() => void open(item.video_id)}
              >
                {item.title}
              </Button>
              <p className="px-3 text-xs text-muted">
                {item.channel} · {item.why}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
