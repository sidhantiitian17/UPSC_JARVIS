import { useBrowserCopy } from '../i18n/screens/browser-lecture'
import { cn } from '../lib/utils'
import { ShortsToggle } from '../shorts-toggle'
import { VideoCard, YouTubeHome } from '../lecture/youtube-home'
import type {
  FocusBrowserApi,
  FocusDownload,
  FocusTab,
  FocusTabsState,
  PlayerSource,
  PlayerResult
} from '@jarvis/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'

import { LecturePanel } from '../lecture/lecture-panel'
import { FocusBookmarks } from './focus-bookmarks'
import { FullPageBar, FullScreenButton } from './full-page'
import { FULL_PANE, useFullPage } from './use-full-page'

type StudyState = 'shorts' | 'idle' | 'loading' | 'opened' | 'blocked' | 'unavailable'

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

function fileSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return ` · ${bytes} B`
  if (bytes < 1024 * 1024) return ` · ${(bytes / 1024).toFixed(1)} KB`
  return ` · ${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function BrowserScreen({ start }: { start?: PlayerSource }): React.JSX.Element {
  const t = useBrowserCopy()
  const [tab, setTab] = useState<'web' | PlayerSource>(start ?? 'web')
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['web', 'youtube', 'music'] as const).map((id) => (
          <Button
            key={id}
            aria-pressed={tab === id}
            variant={tab === id ? 'secondary' : 'ghost'}
            onClick={() => setTab(id)}
          >
            {{ web: t('studyWeb'), youtube: 'YouTube', music: 'YouTube Music' }[id]}
          </Button>
        ))}
      </div>
      {tab === 'web' ? <StudyWeb /> : <PlayerTab key={tab} source={tab} />}
    </>
  )
}

function StudyWeb(): React.JSX.Element {
  const t = useBrowserCopy()
  const api = window.jarvis?.ext?.['focus-browser']
  const pane = useRef<HTMLDivElement>(null)
  // The controls above the pane can push the page below the fold; opening a
  // page brings the pane to the owner instead of leaving them to scroll.
  const revealPane = useCallback(async (): Promise<void> => {
    pane.current?.scrollIntoView?.({ block: 'start' })
    // Scrolling under the shell band can leave the pane covered for a frame;
    // measuring then gives a zero rect and the page refuses to open. Wait for
    // the scroll to settle and measure again before giving up.
    for (let i = 0; i < 10 && pane.current && measure(pane.current).width === 0; i++) {
      await new Promise((done) => setTimeout(done, 50))
    }
  }, [])
  const request = useRef(0)
  const [url, setUrl] = useState('')
  const [state, setState] = useState<StudyState>('idle')
  const [tabs, setTabs] = useState<FocusTab[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [downloads, setDownloads] = useState<FocusDownload[]>([])
  const [notice, setNotice] = useState<'blocked' | 'shorts' | null>(null)
  const editing = useRef(false)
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
  const activeTab = tabs.find((tab) => tab.id === activeId)
  const active = activeTab ? !!activeTab.url : state === 'opened' || state === 'loading'
  const full = useFullPage(active, api?.onEscape, api?.onFullscreenToggle)
  const applyTabs = useCallback((next?: Partial<FocusTabsState>): void => {
    if (!next?.tabs) return
    setTabs(next.tabs)
    setActiveId(next.activeId ?? null)
    const current = next.tabs.find((tab) => tab.id === next.activeId)
    // The address box follows the active tab, unless the owner is typing in it.
    if (!editing.current) setUrl(current?.url ?? '')
    if (current) setState(current.url ? 'opened' : 'idle')
    else if (next.tabs.length === 0) setState((prev) => (prev === 'shorts' ? prev : 'idle'))
  }, [])
  useEffect(() => api?.onTabs?.(applyTabs), [api, applyTabs])
  useEffect(() => api?.onDownloads?.(setDownloads), [api])
  useEffect(() => api?.onNotice?.(setNotice), [api])
  useEffect(() => {
    void api
      ?.downloads?.()
      .then(setDownloads)
      .catch(() => {})
  }, [api])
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

  async function open(target?: string): Promise<void> {
    if (!api || !pane.current) return
    const address = (target ?? url).trim()
    if (target) setUrl(target)
    editing.current = false
    setNotice(null)
    const id = ++request.current
    setState('loading')
    await revealPane()
    try {
      const result = await api.open(address, measure(pane.current), pauseAds)
      if (id === request.current) {
        applyTabs(result)
        setState(result.kind)
      }
    } catch {
      if (id === request.current) setState('unavailable')
    }
  }

  async function addTab(): Promise<void> {
    if (!api || !pane.current) return
    editing.current = false
    setNotice(null)
    try {
      applyTabs(await api.newTab(measure(pane.current)))
      setUrl('')
    } catch {
      setState('unavailable')
    }
  }

  async function switchTab(id: string): Promise<void> {
    if (!api || !pane.current) return
    editing.current = false
    setNotice(null)
    await revealPane()
    try {
      applyTabs(await api.activateTab(id, measure(pane.current)))
    } catch {
      setState('unavailable')
    }
  }

  async function closeOneTab(id: string): Promise<void> {
    if (!api) return
    editing.current = false
    try {
      applyTabs(await api.closeTab(id, pane.current ? measure(pane.current) : undefined))
    } catch {
      setState('unavailable')
    }
  }

  async function openOneDownload(item: FocusDownload): Promise<void> {
    if (!api || !pane.current) return
    editing.current = false
    setNotice(null)
    if (item.isPdf) await revealPane()
    try {
      const result = await api.openDownload(item.id, measure(pane.current))
      applyTabs(result)
      // A PDF opens in its viewer tab; anything else opened in its own app,
      // so the browser state only follows the PDF.
      if (result.kind !== 'opened') setState('unavailable')
      else if (item.isPdf) setState('opened')
    } catch {
      setState('unavailable')
    }
  }

  return (
    <section className="grid grid-cols-[minmax(0,1fr)_minmax(16rem,30%)] gap-3 [&>*:not(:nth-last-child(-n+2))]:col-span-full">
      <h1 className="text-2xl font-semibold">{t('focusHeading')}</h1>
      <FocusBookmarks currentUrl={url} onOpen={(target) => void open(target)} />
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t('tabs')}>
        {tabs.map((tab) => (
          <span
            key={tab.id}
            className={cn(
              'inline-flex max-w-56 items-center rounded-t-lg border border-b-0 pl-1',
              tab.id === activeId
                ? 'border-line bg-surface-2'
                : 'border-transparent bg-surface/60 hover:bg-surface-2/60'
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              className={cn(
                'min-h-10 min-w-0 truncate px-2 text-sm',
                tab.id === activeId ? 'font-semibold' : 'text-muted'
              )}
              title={tab.url || tab.title}
              onClick={() => void switchTab(tab.id)}
            >
              {tab.kind === 'pdf' ? 'PDF · ' : ''}
              {tab.title}
              {tab.loading ? ' …' : ''}
            </button>
            <button
              type="button"
              aria-label={t('closeTab', { title: tab.title })}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface hover:text-fg"
              onClick={() => void closeOneTab(tab.id)}
            >
              ×
            </button>
          </span>
        ))}
        <Button disabled={!api} onClick={() => void addTab()}>
          + {t('newTab')}
        </Button>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void open()
        }}
      >
        <input
          aria-label={t('studyUrl')}
          placeholder="https://upsc.gov.in"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-sm"
          value={url}
          onChange={(event) => {
            editing.current = true
            setUrl(event.target.value)
          }}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={!api || !url.trim() || state === 'loading'}
        >
          {t('open')}
        </Button>
        <Button
          disabled={!active}
          onClick={() => {
            if (activeTab) {
              void closeOneTab(activeTab.id)
              return
            }
            request.current++
            void api?.close().then(
              () => setState('idle'),
              () => setState('unavailable')
            )
          }}
        >
          {t('closePage')}
        </Button>
        {active && <FullScreenButton full={full} />}
      </form>
      <FullPageBar label={activeTab?.title || url} full={full}>
        {time && time.remaining > 0 && (
          <Button variant="danger" onClick={() => void syncBreak('end')}>
            {t('endBreak', { time: clock(time.remaining) })}
          </Button>
        )}
      </FullPageBar>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={active} title={t('adTitle')} onClick={() => setPauseAds(!pauseAds)}>
          {pauseAds ? t('adsAllowed') : t('adsBlocked')}
        </Button>
        {time &&
          (time.remaining > 0 ? (
            <Button variant="danger" onClick={() => void syncBreak('end')}>
              {t('endBreak', { time: clock(time.remaining) })}
            </Button>
          ) : time.cooldown > 0 ? (
            <span className="text-sm text-muted">
              {t('cooldown', { time: clock(time.cooldown) })}
            </span>
          ) : (
            <Button disabled={active} onClick={() => void syncBreak('start')}>
              {t('break')}
            </Button>
          ))}
        <span className="text-sm text-muted">
          {time?.remaining ? t('freeBrowsing') : t('breakCost')}
        </span>
      </div>
      <p role="status" className="text-sm text-muted">
        {api ? t(notice ?? state) : t('focusUnavailable')}
      </p>
      <section aria-label={t('downloads')} className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium">{t('downloads')}</h2>
          {downloads.some((item) => item.state !== 'progressing') && (
            <Button
              onClick={() =>
                void api
                  ?.clearDownloads()
                  .then(setDownloads)
                  .catch(() => {})
              }
            >
              {t('clearDownloads')}
            </Button>
          )}
        </div>
        {downloads.length === 0 ? (
          <p className="text-sm text-muted">{t('noDownloads')}</p>
        ) : (
          <ul className="grid max-h-32 gap-1 overflow-auto">
            {downloads.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2 py-1"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.name}</span>
                  <span className="block break-all text-xs text-muted">
                    {t(
                      item.state === 'progressing'
                        ? 'dlProgressing'
                        : item.state === 'completed'
                          ? 'dlCompleted'
                          : item.state === 'cancelled'
                            ? 'dlCancelled'
                            : 'dlInterrupted'
                    )}
                    {fileSize(item.received || item.total)} · {item.path}
                  </span>
                </span>
                <Button
                  disabled={item.state !== 'completed'}
                  onClick={() => void openOneDownload(item)}
                >
                  {t('openDownload')}
                </Button>
                <Button onClick={() => void api?.revealDownload(item.id).catch(() => {})}>
                  {t('showInFolder')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div
        ref={pane}
        data-testid="page-pane"
        className={
          full.active
            ? FULL_PANE
            : cn(
                'grid h-[calc(100vh-280px-var(--band,0px))] min-h-48 scroll-mt-24 place-items-center break-words [overflow-wrap:anywhere] rounded-lg border border-line bg-surface-2',
                active && 'look-quiet'
              )
        }
      >
        {full.active && t('fullLoading')}
        {!active && (
          <div data-testid="empty-state" className="p-6 text-center">
            <h2 className="font-semibold">{t('noPage')}</h2>
            <p className="mt-2 text-sm text-muted">{t('emptyPage')}</p>
          </div>
        )}
      </div>
      <LecturePanel />
    </section>
  )
}

function PlayerTab({ source }: { source: PlayerSource }): React.JSX.Element {
  const t = useBrowserCopy()
  const api = window.jarvis?.ext?.player
  const pane = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PlayerResult[]>([])
  const [message, setMessage] = useState<
    | ''
    | 'playerDisplay'
    | 'playerOpening'
    | 'playerSearching'
    | 'playerUnavailable'
    | 'playerLocked'
    | 'playerEmpty'
    | 'playerFailed'
    | 'playerShortsOut'
  >('')
  const [busy, setBusy] = useState(false)
  const [shortsChanges, setShortsChanges] = useState(0)
  const [opened, setOpened] = useState(false)
  const full = useFullPage(opened, api?.onEscape, api?.onFullscreenToggle)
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
        void api.display(source, rect).catch(() => setMessage('playerDisplay'))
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
    setMessage(item ? 'playerOpening' : 'playerSearching')
    setResults([])
    try {
      if (item) {
        // The owner clicked this result: their approval, so it plays at once.
        const state = await api.open(source, item.videoId, lecture)
        setOpened(!!state)
        if (state) pane.current?.scrollIntoView?.({ block: 'start' })
        setMessage(
          !state
            ? lecture
              ? 'playerShortsOut'
              : 'playerUnavailable'
            : state.locked
              ? 'playerLocked'
              : ''
        )
      } else {
        const items = await api.search(source, query)
        setResults(items)
        setMessage(items.length ? '' : 'playerEmpty')
      }
    } catch {
      setMessage('playerFailed')
    } finally {
      setBusy(false)
    }
  }
  const lecture = source === 'youtube'
  return (
    <section className="grid gap-3">
      <h1 className="text-2xl font-semibold">{lecture ? 'YouTube' : 'YouTube Music'}</h1>
      <FullPageBar label={lecture ? 'YouTube' : 'YouTube Music'} full={full} />
      <ShortsToggle
        onChange={() => {
          setResults([])
          setShortsChanges((n) => n + 1)
        }}
        disabled={busy}
      />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <input
          type="search"
          aria-label={t('playerSearch')}
          placeholder={lecture ? t('findLecture') : t('findSong')}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3"
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!api || busy || !query.trim()}>
          {t('search')}
        </Button>
        {opened && <FullScreenButton full={full} />}
      </form>
      {message && <p role="status">{t(message)}</p>}
      {results.length > 0 && (
        <ul
          aria-label={t('playerSearch')}
          className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4"
        >
          {results.map((item) => (
            <li key={item.videoId}>
              <VideoCard
                videoId={item.videoId}
                title={item.title}
                channel={item.channel}
                duration={item.duration}
                onOpen={() => void run(item)}
              />
            </li>
          ))}
        </ul>
      )}
      {lecture && (
        <YouTubeHome
          key={shortsChanges}
          onOpened={() => pane.current?.scrollIntoView?.({ block: 'start' })}
        />
      )}
      <div className={lecture ? 'grid grid-cols-[minmax(0,1fr)_minmax(16rem,30%)] gap-3' : ''}>
        <div
          ref={pane}
          data-testid="player-pane"
          className={
            full.active
              ? FULL_PANE
              : 'look-quiet grid h-[calc(100vh-320px)] min-h-48 scroll-mt-24 place-items-center break-words [overflow-wrap:anywhere] rounded-lg border border-line bg-surface-2 text-sm text-muted'
          }
        >
          {full.active ? t('fullLoading') : lecture ? t('chooseLecture') : t('chooseSong')}
        </div>
        {lecture && <LecturePanel />}
      </div>
    </section>
  )
}
