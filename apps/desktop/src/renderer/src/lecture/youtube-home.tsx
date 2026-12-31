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
  // A 404 here means this build's sidecar has no feed route at all (a packaging fault),
  // not that a search found nothing; the raw "Not Found" detail says neither.
  if (error instanceof ApiError && error.status === 404) {
    return 'The feed is missing from this build of the app. Reinstall or update it, then try again.'
  }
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
            ? 'In the lecture desk, allow its channel, then check relevance or approve it yourself.'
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
      {((feed && feed.items.length === 0) || error) && (
        <StarterFeed player={player} open={open} />
      )}
    </>
  )
}

// Starter topics searched on YouTube's own results page inside the player: no API key,
// no allowed channel and no plan needed. The checked feed above stays the verified one.
const STARTERS: [string, string][] = [
  ['Polity', 'Indian Polity UPSC lecture'],
  ['Modern History', 'Modern History India UPSC lecture'],
  ['Geography', 'Geography UPSC lecture'],
  ['Economy', 'Indian Economy UPSC lecture'],
  ['Environment', 'Environment and Ecology UPSC lecture'],
  ['Current affairs', 'UPSC current affairs today'],
  ['Motivation', 'UPSC motivation topper strategy']
]

// Well-known UPSC channels, suggested only: nothing is allowed until the owner chooses
// one, and it can be removed again in the lecture desk.
const SUGGESTED: [string, string][] = [
  ['StudyIQ IAS', '@StudyIQEducationLtd'],
  ['Drishti IAS (Hindi)', '@DrishtiIASvideos'],
  ['Drishti IAS (English)', '@DrishtiIASEnglish'],
  ['Unacademy UPSC', '@unacademyupsc101']
]

function StarterFeed({
  player,
  open
}: {
  player: DesktopPlayerApi
  open: (videoId: string) => Promise<void>
}): React.JSX.Element {
  const [results, setResults] = useState<{ videoId: string; title: string }[]>([])
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [sources, setSources] = useState<string[] | null>(null)

  useEffect(() => {
    let left = false
    api<string[]>('GET', '/lectures/sources').then(
      (list) => {
        if (!left) setSources(list)
      },
      () => undefined // No source list, no suggestions; the starter search still works.
    )
    return () => {
      left = true
    }
  }, [])

  async function search(name: string, query: string): Promise<void> {
    setBusy(true)
    setNote('')
    setTopic(name)
    try {
      const found = await player.search('youtube', query)
      setResults(found)
      if (!found.length) setNote('YouTube returned nothing for this topic. Try another.')
    } catch {
      setResults([])
      setNote('YouTube search did not answer. Check the connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function allow(handle: string): Promise<void> {
    if (!sources) return
    setBusy(true)
    try {
      setSources(await api<string[]>('PUT', '/lectures/sources', [...sources, handle]))
      setNote(`${handle} is allowed now. It can be removed in the lecture desk.`)
    } catch {
      setNote('That channel could not be allowed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const suggested = SUGGESTED.filter(
    ([, handle]) => !sources?.some((s) => s.toLowerCase() === handle.toLowerCase())
  )
  return (
    <div className="grid gap-2 rounded-lg border border-line p-3">
      <h3 className="font-semibold">Starter study &amp; motivation — no key needed</h3>
      <p className="text-xs text-muted">
        The checked feed above needs a YouTube search key, allowed channels, today&apos;s plan and
        Study AI. Until those are set up, pick a topic: JARVIS searches YouTube&apos;s own results
        page in the player. These results are unchecked — JARVIS has not verified them — and a
        video still opens locked until you allow its channel and check or approve it in the
        lecture desk.
      </p>
      <div className="flex flex-wrap gap-2">
        {STARTERS.map(([name, query]) => (
          <Button
            key={name}
            variant={topic === name ? 'secondary' : 'ghost'}
            disabled={busy}
            onClick={() => void search(name, query)}
          >
            {name}
          </Button>
        ))}
      </div>
      {busy && <p role="status">Working…</p>}
      {note && <p className="text-sm">{note}</p>}
      {results.length > 0 && (
        <ul className="grid gap-2">
          {results.map((item) => (
            <li key={item.videoId} className="rounded-lg border border-line p-2 text-sm">
              <Button
                variant="ghost"
                className="h-auto justify-start text-left"
                disabled={busy}
                onClick={() => void open(item.videoId)}
              >
                {item.title}
              </Button>
              <p className="px-3 text-xs text-muted">
                Unchecked YouTube search result for {topic}
              </p>
            </li>
          ))}
        </ul>
      )}
      {sources && suggested.length > 0 && (
        <>
          <p className="text-xs text-muted">
            Suggested UPSC channels for the checked feed. Allow only the ones you trust:
          </p>
          <div className="flex flex-wrap gap-2">
            {suggested.map(([name, handle]) => (
              <Button key={handle} disabled={busy} onClick={() => void allow(handle)}>
                Allow {name} ({handle})
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
