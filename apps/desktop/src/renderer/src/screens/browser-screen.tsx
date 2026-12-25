import type { FocusBrowserApi } from '@jarvis/shared'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'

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
  return {
    x,
    y,
    width: Math.floor(Math.min(rect.right, innerWidth)) - x,
    height: Math.floor(Math.min(rect.bottom, innerHeight)) - y
  }
}

export function BrowserScreen(): React.JSX.Element {
  const api = window.jarvis?.ext?.['focus-browser']
  const pane = useRef<HTMLDivElement>(null)
  const request = useRef(0)
  const [url, setUrl] = useState('')
  const [state, setState] = useState<keyof typeof messages>('idle')
  const [pauseAds, setPauseAds] = useState(false)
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
    <section className="grid gap-3">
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
      <div>
        <Button
          disabled={active}
          title="Close the page to change ad filtering for incompatible sites"
          onClick={() => setPauseAds(!pauseAds)}
        >
          {pauseAds ? 'Ads: allowed' : 'Ads: blocked'}
        </Button>
      </div>
      <p role="status" className="text-sm text-muted">
        {api ? messages[state] : 'Focus Browser is unavailable.'}
      </p>
      <div
        ref={pane}
        className="grid h-[calc(100vh-220px)] min-h-48 place-items-center rounded-lg border border-line bg-surface-2"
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
    </section>
  )
}
