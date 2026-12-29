import { MiniPlayer } from './mini-player'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { Maximize2, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { APP_NAME, SCREENS, type ScreenId } from '@jarvis/shared'
import { SidecarStatus } from './components/sidecar-status'
import { BackgroundProgressStrip } from './components/background-progress-strip'
import { TimerChip } from './timer/timer-chip'
import { useTimer } from './timer/timer-context'
import { BreakAfterGate } from './timer/break-after-gate'
import { BreakReminders } from './timer/break-reminders'
import { LateNightNotice } from './timer/late-night-notice'
import { DistractionFreeContext, useDistractionFree } from './timer/distraction-free'
import { useSidePanel } from './use-side-panel'
import { useGate } from './gate/gate-host'
import { Button } from './components/ui/button'
import { SCREEN_META } from './screens'
import { cn } from './lib/utils'
import { ProactiveBriefBanner } from './today/proactive-brief-banner'
import { OfflineBanner } from './components/offline-banner'
import { ModSlot } from './mods/mod-frame'
import { AgentProvider } from './agent/agent-context'
import { AgentWakeCard } from './agent/agent-wake-card'
import { useLocale } from './i18n/locale-context'
import { LookBackdrop } from './look/look-backdrop'
import { NAV_MESSAGES } from './i18n/catalogue'

/** At desktop minimum width the existing text label becomes a compact flyout.
 *  Keep it dismissible even for a pointer user whose keyboard focus is elsewhere. */
function NavigationLink({ id }: { id: ScreenId }): React.JSX.Element {
  const { icon: Icon } = SCREEN_META[id]
  const { locale, t } = useLocale()
  const label = t(NAV_MESSAGES[id])
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!hovered && !focused) return
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setDismissed(true)
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [hovered, focused])

  return (
    <NavLink
      to={`/${id}`}
      lang={locale}
      aria-label={label}
      data-label-dismissed={dismissed}
      onMouseEnter={() => {
        setHovered(true)
        setDismissed(false)
      }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => {
        setFocused(true)
        setDismissed(false)
      }}
      onBlur={() => setFocused(false)}
      className={({ isActive }) =>
        cn(
          'shell-nav-link flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm',
          isActive ? 'bg-control font-semibold text-fg' : 'text-muted hover:text-fg'
        )
      }
    >
      <Icon className="shrink-0" aria-hidden size={18} />
      <span className="shell-nav-label" aria-hidden="true">
        {label}
      </span>
    </NavLink>
  )
}

export function Shell(): React.JSX.Element {
  const main = useRef<HTMLElement>(null)
  const { locale, t } = useLocale()
  const free = useDistractionFree()
  const panel = useSidePanel()
  const PanelIcon = panel.hidden ? PanelLeftOpen : PanelLeftClose
  const gate = useGate()
  const { state: timer } = useTimer()
  // Today begins with the next step, also when the screen before it was scrolled down.
  const { pathname } = useLocation()
  const onToday = pathname === '/today'
  // The chat has its own way out of full screen, and nothing may lie over its Send button.
  const inChat = pathname === '/agent'
  useEffect(() => {
    if (onToday && main.current) main.current.scrollTop = 0
  }, [onToday])
  const focusing = timer.status === 'running' && timer.kind === 'focus'
  return (
    <AgentProvider>
      <div className="shell relative flex h-full">
        <LookBackdrop focused={free.active} />
        <a
          href="#main-content"
          lang={locale}
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface-2 focus:px-4 focus:py-3 focus:text-fg"
          onClick={(event) => {
            // HashRouter owns the URL hash. Move focus, not the application route.
            event.preventDefault()
            main.current?.focus()
          }}
        >
          {t('skipContent')}
        </a>
        {free.active && inChat ? null : free.active ? (
          <div className="fixed right-4 bottom-4 z-40 flex flex-col items-end gap-2 bg-surface">
            <TimerChip />
            <Button lang={locale} onClick={free.leave}>
              {t('leaveDistractionFree')}
            </Button>
          </div>
        ) : panel.hidden ? null : (
          <aside
            id="side-panel"
            className="shell-nav-rail relative flex w-60 shrink-0 flex-col gap-4 border-r border-line bg-side p-3 pt-0"
          >
            <div className="window-row shell-title">
              <span className="max-[1200px]:hidden">{APP_NAME}</span>
            </div>
            <nav lang={locale} aria-label={t('mainNavigation')} className="flex flex-col gap-1">
              {SCREENS.map((id) => (
                <NavigationLink key={id} id={id} />
              ))}
            </nav>
            <div className="mt-auto flex flex-col gap-2">
              <Button
                variant="ghost"
                lang={locale}
                aria-label={t('distractionFreeMode')}
                className="shell-free justify-start px-3 font-normal"
                onClick={free.enter}
              >
                <Maximize2 className="shrink-0" aria-hidden size={18} />
                <span className="max-[1200px]:hidden">{t('distractionFree')}</span>
              </Button>
              <TimerChip />
            </div>
          </aside>
        )}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="window-row" data-buttons-here={panel.hidden || free.active} />
          {!free.active && (
            // One button in one place, so it keeps the focus. It sits in the empty left margin of the screen.
            <button
              type="button"
              lang={locale}
              aria-label={t(panel.hidden ? 'showSidePanel' : 'hideSidePanel')}
              title={t(panel.hidden ? 'showSidePanel' : 'hideSidePanel')}
              aria-expanded={!panel.hidden}
              aria-controls={panel.hidden ? undefined : 'side-panel'}
              onClick={panel.toggle}
              className="shell-panel-toggle absolute top-1 z-10 grid size-[28px] place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
            >
              <PanelIcon aria-hidden size={18} />
            </button>
          )}
          {/* relative: hidden text for screen readers must scroll with the page, not stretch the window */}
          <main
            id="main-content"
            ref={main}
            tabIndex={-1}
            className="shell-main relative min-h-0 min-w-0 flex-1 overflow-auto p-8 pt-1"
          >
            <div aria-hidden className="look-band" />
            <SidecarStatus />
            <MiniPlayer />
            <OfflineBanner />
            <BackgroundProgressStrip compact={focusing} />
            <ProactiveBriefBanner />
            <AgentWakeCard />
            <BreakAfterGate
              gateRevision={gate.gateRevision}
              restudy={gate.readerRequest !== null}
            />
            <BreakReminders gateOpen={gate.annotationsLocked} />
            {focusing && <LateNightNotice />}
            <ModSlot slot="band" />
            <div className="look-sheet">
              <DistractionFreeContext.Provider value={free}>
                <Outlet />
              </DistractionFreeContext.Provider>
            </div>
          </main>
          {(free.active ? inChat : panel.hidden) && (
            // Its own row under the screen, so it never covers a button. Gone while no timer runs.
            <div className="shell-timer-row flex justify-end px-4 pb-4 empty:hidden">
              <TimerChip />
            </div>
          )}
        </div>
        <ModSlot slot="side" />
      </div>
    </AgentProvider>
  )
}
