import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopPlayerApi, components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useBrowserCopy } from '../i18n/screens/browser-lecture'
import { HOME_TOPICS, STARTERS, keepStarter, mixStarter, type StarterItem } from './starter-feed'

type Feed = components['schemas']['Feed']
type Card = StarterItem & { why?: string }

export function YouTubeHome({ onOpened }: { onOpened?: () => void }): React.JSX.Element {
  const t = useBrowserCopy()
  const player = window.jarvis?.ext?.player
  return (
    <section aria-label={t('jarvisFeed')} className="grid gap-3">
      {player && <PreparedFeed player={player} onOpened={onOpened} />}
    </section>
  )
}

/**
 * One video in the grid, YouTube-style: thumbnail, duration badge, title,
 * channel. A thumbnail that cannot load (offline, removed video) falls back
 * to the channel initial instead of a broken-image icon in a blank box.
 */
export function VideoCard({
  videoId,
  title,
  channel,
  duration,
  meta,
  onOpen
}: {
  videoId: string
  title: string
  channel?: string
  duration?: string
  meta?: string
  onOpen: () => void
}): React.JSX.Element {
  const [thumbOk, setThumbOk] = useState(true)
  return (
    <button
      type="button"
      className="group grid w-full gap-2 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2"
      onClick={onOpen}
    >
      <span className="relative block aspect-video overflow-hidden rounded-xl bg-surface-2 ring-line transition group-hover:ring-2">
        {thumbOk ? (
          <img
            src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
            onError={() => setThumbOk(false)}
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid h-full w-full place-items-center bg-gradient-to-br from-surface-2 to-surface text-4xl font-bold text-muted"
          >
            {(channel || title).trim().charAt(0).toUpperCase() || '▶'}
          </span>
        )}
        {duration && (
          <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 text-xs text-white">
            {duration}
          </span>
        )}
      </span>
      <span className="line-clamp-2 text-sm font-medium">{title}</span>
      {(channel || meta) && (
        <span className="text-xs text-muted">{[channel, meta].filter(Boolean).join(' · ')}</span>
      )}
    </button>
  )
}

function problem(error: unknown): string {
  // A 404 here means this build's sidecar has no checked-feed route. The
  // study feed below needs no key and no sidecar route, so it still fills.
  if (error instanceof ApiError && error.status === 404) {
    return 'The checked feed is missing from this build, so only the study feed below is shown.'
  }
  const detail = error instanceof ApiError && (error.body as { detail?: unknown } | null)?.detail
  return typeof detail === 'string'
    ? detail
    : 'The checked feed could not be read. The study feed below still works.'
}

// Well-known UPSC channels, suggested only: nothing is allowed until the owner chooses
// one, and it can be removed again in the lecture desk.
const SUGGESTED: [string, string][] = [
  ['StudyIQ IAS', '@StudyIQEducationLtd'],
  ['Drishti IAS (Hindi)', '@DrishtiIASvideos'],
  ['Drishti IAS (English)', '@DrishtiIASEnglish'],
  ['Unacademy UPSC', '@unacademyupsc101']
]

/**
 * YouTube as it looks, filled only with study and motivation. The grid is
 * there on open with no API key: starter topics are searched on YouTube's
 * own results page in the player and kept only when the title plainly names
 * study (see starter-feed). A checked feed, when the owner set one up with
 * a key, allowed channels and Study AI, sits on top of the same grid.
 * Clicking a video is the owner's approval, so it plays at once; the
 * Shorts setting still holds in the player.
 */
function PreparedFeed({
  player,
  onOpened
}: {
  player: DesktopPlayerApi
  onOpened?: () => void
}): React.JSX.Element {
  const [feed, setFeed] = useState<Feed | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [cards, setCards] = useState<Card[]>([])
  const [loadingFeed, setLoadingFeed] = useState(true)
  const [feedNote, setFeedNote] = useState('')
  const [topic, setTopic] = useState('For you')
  const [sources, setSources] = useState<string[] | null>(null)
  const alive = useRef(true)
  // Only the latest feed request may fill the grid: a slow topic search must
  // not overwrite the topic the owner picked after it.
  const feedSeq = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // When the Antigravity brain is on, one batched lecture_task gets the final
  // say over the deterministic title check; off or unreachable, that check
  // alone decides (starter-feed). Never blocks the grid from showing.
  const brainCheck = useCallback(async (items: StarterItem[]): Promise<StarterItem[]> => {
    if (!items.length) return items
    try {
      const answer = await api<{ checked: boolean; relevant_ids: string[]; label: string }>(
        'POST',
        '/lectures/relevance',
        {
          items: items.map((item) => ({
            video_id: item.videoId,
            title: item.title,
            channel: item.channel,
            topic: item.topic
          }))
        }
      )
      if (!answer.checked) return items
      const keep = new Set(answer.relevant_ids)
      if (alive.current) setFeedNote(`Relevance checked by Antigravity — ${answer.label}.`)
      return items.filter((item) => keep.has(item.videoId))
    } catch {
      return items
    }
  }, [])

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

  const loadHome = useCallback(
    async (reset = true): Promise<void> => {
      const seq = ++feedSeq.current
      // On first mount the initial state already says loading / For you.
      if (reset) {
        setLoadingFeed(true)
        setFeedNote('')
        setTopic('For you')
      }
      try {
        const shortsOn = await player.shorts()
        const groups = await Promise.all(
          HOME_TOPICS.map(async ([name, query]) => {
            try {
              return keepStarter(await player.search('youtube', query), name, shortsOn)
            } catch {
              return [] // One topic failing never empties the whole feed.
            }
          })
        )
        if (!alive.current || seq !== feedSeq.current) return
        const raw = mixStarter(groups)
        const mixed = await brainCheck(raw)
        if (!alive.current || seq !== feedSeq.current) return
        setCards(mixed)
        if (!raw.length)
          setFeedNote('YouTube did not answer just now. Check the connection and try again.')
        else if (!mixed.length)
          setFeedNote((note) =>
            [note, 'No clear study or motivation video came back. Try another topic.']
              .filter(Boolean)
              .join(' ')
          )
      } finally {
        if (alive.current && seq === feedSeq.current) setLoadingFeed(false)
      }
    },
    [player, brainCheck]
  )

  useEffect(() => {
    const home = setTimeout(() => void loadHome(false), 0)
    api<string[]>('GET', '/lectures/sources').then(
      (list) => alive.current && setSources(list),
      () => undefined // No source list, no suggestions; the feed still works.
    )
    const id = setTimeout(
      () =>
        void work(async () => {
          const saved = await api<Feed>('GET', `/lecture-feed?shorts=${await player.shorts()}`)
          if (!alive.current) return
          setFeed(saved)
          if (saved.auto && !saved.prepared) await prepare()
        }),
      0
    )
    return () => {
      clearTimeout(home)
      clearTimeout(id)
    }
  }, [loadHome, player, prepare, work])

  async function pickTopic(name: string, query: string): Promise<void> {
    const seq = ++feedSeq.current
    setLoadingFeed(true)
    setFeedNote('')
    setTopic(name)
    try {
      const shortsOn = await player.shorts()
      const found = keepStarter(await player.search('youtube', query), name, shortsOn)
      const kept = await brainCheck(found.slice(0, 18))
      if (!alive.current || seq !== feedSeq.current) return
      setCards(kept)
      if (!kept.length)
        setFeedNote(`No clear study or motivation video came back for ${name}. Try another topic.`)
    } catch {
      if (alive.current && seq === feedSeq.current) {
        setCards([])
        setFeedNote('YouTube search did not answer. Check the connection and try again.')
      }
    } finally {
      if (alive.current && seq === feedSeq.current) setLoadingFeed(false)
    }
  }

  async function open(videoId: string): Promise<void> {
    setStatus('Opening…')
    try {
      const state = await player.open('youtube', videoId, true)
      if (state) onOpened?.()
      setStatus(
        !state
          ? 'This video did not open. It may be a Short, which your setting keeps out, or YouTube did not load it. Try another.'
          : state.locked
            ? 'In the lecture desk, allow its channel, then check relevance or approve it yourself.'
            : ''
      )
    } catch {
      setStatus('This video did not open. Try again.')
    }
  }

  async function allow(handle: string): Promise<void> {
    if (!sources) return
    try {
      setSources(await api<string[]>('PUT', '/lectures/sources', [...sources, handle]))
      setStatus(`${handle} is allowed now. It can be removed in the lecture desk.`)
    } catch {
      setStatus('That channel could not be allowed. Try again.')
    }
  }

  const checked: Card[] = [
    ...new Map((feed?.items ?? []).map((item) => [item.video_id, item])).values()
  ].map((item) => ({
    videoId: item.video_id,
    title: item.title,
    channel: item.channel,
    duration: '',
    topic: item.topic,
    why: item.why
  }))
  const checkedIds = new Set(checked.map((item) => item.videoId))
  const grid = [...checked, ...cards.filter((item) => !checkedIds.has(item.videoId))]
  // "Add a key / allow a channel / commit a plan" is setup advice for the
  // optional checked feed, not a reason the feed is empty. It never blocks.
  const feedProblem =
    feed?.problem && !/search key|Allow a channel|Commit a study plan/.test(feed.problem)
      ? feed.problem
      : ''
  const suggested = SUGGESTED.filter(
    ([, handle]) => !sources?.some((s) => s.toLowerCase() === handle.toLowerCase())
  )

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">For today&apos;s study</h2>
        <Button disabled={busy} onClick={() => void work(prepare)}>
          {feed?.prepared ? 'Prepare checked feed again' : 'Prepare checked feed'}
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
          Prepare checked feed by itself once a day
        </label>
      </div>
      <p className="text-xs text-muted">
        Opening YouTube searches study and motivation topics on YouTube itself, no key needed, and
        keeps only videos whose titles plainly name study. Preparing the checked feed is optional:
        it sends today&apos;s study topics and your allowed channels to YouTube, and your Study AI
        gets each video&apos;s title and description together with the study topic it should fit.
      </p>
      <div className="flex flex-wrap gap-2" aria-label="Study topics">
        <Button
          variant={topic === 'For you' ? 'secondary' : 'ghost'}
          disabled={loadingFeed}
          onClick={() => void loadHome()}
        >
          For you
        </Button>
        {STARTERS.map(([name, query]) => (
          <Button
            key={name}
            variant={topic === name ? 'secondary' : 'ghost'}
            disabled={loadingFeed}
            onClick={() => void pickTopic(name, query)}
          >
            {name}
          </Button>
        ))}
      </div>
      {error && <p className="text-sm text-muted">{error}</p>}
      {feedProblem && <p className="text-sm">{feedProblem}</p>}
      {status && <p role="status">{status}</p>}
      {loadingFeed && grid.length === 0 && <p role="status">Loading your study feed…</p>}
      {feedNote && !loadingFeed && (
        <p className="text-sm">
          {feedNote}{' '}
          <Button variant="ghost" onClick={() => void loadHome()}>
            Try again
          </Button>
        </p>
      )}
      {grid.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4">
          {grid.map((item) => (
            <li key={item.videoId}>
              <VideoCard
                videoId={item.videoId}
                title={item.title}
                channel={item.channel}
                duration={item.duration}
                meta={[item.topic, item.why].filter(Boolean).join(' · ')}
                onOpen={() => void open(item.videoId)}
              />
            </li>
          ))}
        </ul>
      )}
      {sources && suggested.length > 0 && (
        <div className="grid gap-2">
          <p className="text-xs text-muted">
            Suggested UPSC channels for the checked feed. Allow only the ones you trust:
          </p>
          <div className="flex flex-wrap gap-2">
            {suggested.map(([name, handle]) => (
              <Button key={handle} onClick={() => void allow(handle)}>
                Allow {name} ({handle})
              </Button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
