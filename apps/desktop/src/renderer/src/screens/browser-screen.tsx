import type { FocusBrowserApi } from '@jarvis/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'

import { LecturePanel } from '../lecture/lecture-panel'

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
  const corner = over(right - 24, bottom - 8)?.closest('.fixed')
  if (corner) bottom = Math.min(bottom, Math.floor(corner.getBoundingClientRect().top))
  return { x, y, width: right - x, height: bottom - y }
}

function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function BrowserScreen(): React.JSX.Element {
  const api = window.jarvis?.ext?.['focus-browser']
  const pane = useRef<HTMLDivElement>(null)
  const request = useRef(0)
  const [url, setUrl] = useState('')
  const [state, setState] = useState<keyof typeof messages>('idle')
  const [pauseAds, setPauseAds] = useState(false)
  const [time, setTime] = useState<{ remaining: number; cooldown: number }>()
  const wasFree = useRef(false)
  const syncBreak = useCallback(
    async (action?: 'start' | 'end'): Promise<void> => {
      if (!api) return
      try {
        const result = await api.breakTime(action)
        const free = result.remaining > 0
        if (wasFree.current !== free) {
          request.current++
          setState('idle')
          wasFree.current = free
        }
        setTime(result)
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
  useEffect(
    () =>
      api?.onShorts(() => {
        request.current++
        setState('shorts')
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
      </form>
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
        className="grid h-[calc(100vh-280px)] min-h-48 place-items-center rounded-lg border border-line bg-surface-2"
      >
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
