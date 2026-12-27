import { cn } from '../lib/utils'
import { ShortsToggle } from '../shorts-toggle'
import { YouTubeHome } from '../lecture/youtube-home'
import type { FocusBrowserApi, PlayerSource, PlayerResult } from '@jarvis/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'

import { LecturePanel } from '../lecture/lecture-panel'
import { FullPageBar, FullScreenButton } from './full-page'
import { FULL_PANE, useFullPage } from './use-full-page'

const messages = {
  shorts: 'Shorts blocked. Choose a lecture instead.',
  idle: 'Open a study page to begin. Site data stays in memory until you quit.',
  loading: 'Loading…',
  opened: 'Page opened',
  blocked: 'Use a public HTTPS address without credentials or a custom port.',
  unavailable: 'Could not open this page. Check the address and your connection.'
}

function measure(pane: HTMLElement): Parameters<FocusBrowserApi['resize']>[0] {
  const rect = pane.getBoundingClientRect()
  const x = Math.max(0, Math.ceil(rect.left))
  const y = Math.max(0, Math.ceil(rect.top))
  const right = Math.floor(Math.min(rect.right, innerWidth))
  let bottom = Math.floor(Math.min(rect.bottom, innerHeight))
  // The native page is drawn over all HTML. Hide it under a gate or dialog, and keep it
  // above a timer or notice in the bottom corner.
  const over = (px: number, py: number): Element | null => {
    const hit = document.elementFromPoint(px, py)
    return pane.contains(hit) ? null : (hit ?? document.body)
  }
  const middle = (x + right) / 2
  if (over(middle, y + 8) || over(middle, (y + bottom) / 2))
    return { x: 0, y: 0, width: 0, height: 0 }
  const corner = over(right - 24, bottom - 8)?.closest('.fixed, .shell-timer-row')
  if (corner) bottom = Math.min(bottom, Math.floor(corner.getBoundingClientRect().top))
  return { x, y, width: right - x, height: bottom - y }
}

// Behind the page, so it is read only while the page itself is hidden.
const NOTHING_SHOWN =
  'The page is loading, or a lecture waits for your check. Leave full screen to check it.'

function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function BrowserScreen(): React.JSX.Element {
  const [tab, setTab] = useState<'web' | PlayerSource>('web')
  return (
    <>
      <div className="mb-3 flex gap-2">
        {(['web', 'youtube', 'music'] as const).map((id) => (
          <Button
            key={id}
            aria-pressed={tab === id}
            variant={tab === id ? 'secondary' : 'ghost'}
            onClick={() => setTab(id)}
          >
            {{ web: 'Study web', youtube: 'YouTube', music: 'YouTube Music' }[id]}
          </Button>
        ))}
      </div>
      {tab === 'web' ? <StudyWeb /> : <PlayerTab key={tab} source={tab} />}
    </>
  )
}

function StudyWeb(): React.JSX.Element {
  const api = window.jarvis?.ext?.['focus-browser']
  const pane = useRef<HTMLDivElement>(null)
  const request = useRef(0)
  const [url, setUrl] = useState('')
  const [state, setState] = useState<keyof typeof messages>('idle')
  const [pauseAds, setPauseAds] = useState(false)
  const [time, setTime] = useState<{ remaining: number; cooldown: number }>()
  const syncBreak = useCallback(
    async (action?: 'start' | 'end'): Promise<void> => {
      if (!api) return
      try {
        setTime(await api.breakTime(action))
      } catch {
        setTime(undefined)
      }
    },
    [api]
  )
  useEffect(() => {
    const initial = setTimeout(() => void syncBreak(), 0)
    const interval = setInterval(() => void syncBreak(), 1000)
    return () => {
      clearTimeout(initial)
      clearInterval(interval)
    }
  }, [syncBreak])
  const active = state === 'opened' || state === 'loading'
  const full = useFullPage(active, api?.onEscape)
  useEffect(
    () =>
      api?.onShorts(() => {
        request.current++
        setState('shorts')
      }),
    [api]
  )
  useEffect(
    () =>
      api?.onBreakEnded?.(() => {
        // The main process closed the free-browsing page. Do not bump the
        // request counter: an open started after expiry resolves after this
        // event and must still win.
        setState('idle')
      }),
    [api]
  )

  useEffect(
    () => () => {
      request.current++
      void api?.close().catch(() => {})
    },
    [api]
  )

  useEffect(() => {
    if (!active || !api) return
    let previous = ''
    let frame: number
    // Native views do not follow DOM scrolling or layout shifts from shell banners.
    function sync(): void {
      if (!pane.current || !api) return
      const rect = measure(pane.current)
      const key = JSON.stringify(rect)
      if (key !== previous) {
        previous = key
        void api.resize(rect).catch(() => setState('unavailable'))
      }
      frame = requestAnimationFrame(sync)
    }
    sync()
    return () => cancelAnimationFrame(frame)
  }, [active, api])

  async function open(): Promise<void> {
    if (!api || !pane.current) return
    const id = ++request.current
    setState('loading')
    try {
      const result = await api.open(url.trim(), measure(pane.current), pauseAds)
      if (id === request.current) setState(result.kind)
    } catch {
      if (id === request.current) setState('unavailable')
    }
  }

  return (
    <section className="grid grid-cols-[minmax(0,1fr)_minmax(16rem,30%)] gap-3 [&>*:not(:nth-last-child(-n+2))]:col-span-full">
      <h1 className="text-2xl font-semibold">Focus Browser</h1>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void open()
        }}
      >
        <input
          aria-label="Study URL"
          placeholder="https://upsc.gov.in"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-sm"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={!api || !url.trim() || state === 'loading'}
        >
          Open
        </Button>
        <Button
          disabled={!active}
          onClick={() => {
            request.current++
            void api?.close().then(
              () => setState('idle'),
              () => setState('unavailable')
            )
          }}
        >
          Close page
        </Button>
        {active && <FullScreenButton full={full} />}
      </form>
      <FullPageBar label={url} full={full}>
        {time && time.remaining > 0 && (
          <Button variant="danger" onClick={() => void syncBreak('end')}>
            End break · {clock(time.remaining)}
          </Button>
        )}
      </FullPageBar>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={active}
          title="Close the page to change ad filtering for incompatible sites"
          onClick={() => setPauseAds(!pauseAds)}
        >
          {pauseAds ? 'Ads: allowed' : 'Ads: blocked'}
        </Button>
        {time &&
          (time.remaining > 0 ? (
            <Button variant="danger" onClick={() => void syncBreak('end')}>
              End break · {clock(time.remaining)}
            </Button>
          ) : time.cooldown > 0 ? (
            <span className="text-sm text-muted">Cooldown · {clock(time.cooldown)}</span>
          ) : (
            <Button disabled={active} onClick={() => void syncBreak('start')}>
              5 min break
            </Button>
          ))}
        <span className="text-sm text-muted">
          {time?.remaining
            ? 'Free browsing · page closes when break ends'
            : 'Break cost: 25 min cooldown · close page to change controls'}
        </span>
      </div>
      <p role="status" className="text-sm text-muted">
        {api ? messages[state] : 'Focus Browser is unavailable.'}
      </p>
      <div
        ref={pane}
        data-testid="page-pane"
        className={
          full.active
            ? FULL_PANE
            : cn(
                'grid h-[calc(100vh-280px-var(--band,0px))] min-h-48 place-items-center rounded-lg border border-line bg-surface-2',
                active && 'look-quiet'
              )
        }
      >
        {full.active && NOTHING_SHOWN}
        {!active && (
          <div data-testid="empty-state" className="p-6 text-center">
            <h2 className="font-semibold">No page open</h2>
            <p className="mt-2 text-sm text-muted">
              Enter a study URL above. Pop-ups, downloads and site permissions are blocked.
            </p>
          </div>
        )}
      </div>
      <LecturePanel />
    </section>
  )
}

function PlayerTab({ source }: { source: PlayerSource }): React.JSX.Element {
  const api = window.jarvis?.ext?.player
  const pane = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PlayerResult[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState(false)
  const full = useFullPage(opened, api?.onEscape)
  useEffect(() => {
    if (!api) return
    let previous = ''
    let frame: number
    function sync(): void {
      if (!pane.current || !api) return
      const rect = measure(pane.current)
      const key = JSON.stringify(rect)
      if (previous !== key) {
        previous = key
        void api.display(source, rect).catch(() => setMessage('Display unavailable'))
      }
      frame = requestAnimationFrame(sync)
    }
    sync()
    return () => {
      cancelAnimationFrame(frame)
      void api.display(source, null).catch(() => {})
    }
  }, [api, source])
  async function run(item?: PlayerResult): Promise<void> {
    if (!api || busy) return
    setBusy(true)
    setMessage(item ? 'Opening…' : 'Searching…')
    setResults([])
    try {
      if (item) {
        const state = await api.open(source, item.videoId)
        setOpened(!!state)
        setMessage(
          !state ? 'Player unavailable' : state.locked ? 'Check relevance in the lecture desk.' : ''
        )
      } else {
        const items = await api.search(source, query)
        setResults(items)
        setMessage(items.length ? '' : 'No playable results. Try another search.')
      }
    } catch {
      setMessage('Could not reach the player. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const lecture = source === 'youtube'
  return (
    <section className="grid gap-3">
      <h1 className="text-2xl font-semibold">{lecture ? 'YouTube' : 'YouTube Music'}</h1>
      <FullPageBar label={lecture ? 'YouTube' : 'YouTube Music'} full={full} />
      <ShortsToggle onChange={() => setResults([])} disabled={busy} />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <input
          type="search"
          aria-label="Search player"
          placeholder={lecture ? 'Find a lecture' : 'Find a song'}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3"
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!api || busy || !query.trim()}>
          Search
        </Button>
        {opened && <FullScreenButton full={full} />}
      </form>
      {message && <p role="status">{message}</p>}
      {lecture && <YouTubeHome />}
      {results.length > 0 && (
        <div className="grid max-h-44 gap-1 overflow-auto">
          {results.map((item) => (
            <Button
              key={item.videoId}
              className="justify-start text-left"
              onClick={() => void run(item)}
            >
              {item.title}
            </Button>
          ))}
        </div>
      )}
      <div className={lecture ? 'grid grid-cols-[minmax(0,1fr)_minmax(16rem,30%)] gap-3' : ''}>
        <div
          ref={pane}
          data-testid="player-pane"
          className={
            full.active
              ? FULL_PANE
              : 'look-quiet grid h-[calc(100vh-320px)] min-h-48 place-items-center rounded-lg border border-line bg-surface-2 text-sm text-muted'
          }
        >
          {full.active
            ? NOTHING_SHOWN
            : lecture
              ? 'Choose a lecture and approve it before playing.'
              : 'Choose a song. Music continues on other screens.'}
        </div>
        {lecture && <LecturePanel />}
      </div>
    </section>
  )
}
