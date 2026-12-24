import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { APP_NAME, SCREENS, type ScreenId } from '@jarvis/shared'
import { SidecarStatus } from './components/sidecar-status'
import { TimerChip } from './timer/timer-chip'
import { SCREEN_META } from './screens'
import { cn } from './lib/utils'
import { ProactiveBriefBanner } from './today/proactive-brief-banner'

/** At desktop minimum width the existing text label becomes a compact flyout.
 *  Keep it dismissible even for a pointer user whose keyboard focus is elsewhere. */
function NavigationLink({ id }: { id: ScreenId }): React.JSX.Element {
  const { label, icon: Icon } = SCREEN_META[id]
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
          isActive ? 'bg-surface-2 font-semibold text-fg' : 'text-muted hover:text-fg'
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
  return (
    <div className="flex h-full">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface-2 focus:px-4 focus:py-3 focus:text-fg"
        onClick={(event) => {
          // HashRouter owns the URL hash. Move focus, not the application route.
          event.preventDefault()
          main.current?.focus()
        }}
      >
        Skip to content
      </a>
      <aside className="shell-nav-rail flex w-60 shrink-0 flex-col gap-6 border-r border-line bg-surface p-4">
        <div className="px-2 text-lg font-semibold tracking-tight max-[1200px]:hidden">
          {APP_NAME}
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {SCREENS.map((id) => (
            <NavigationLink key={id} id={id} />
          ))}
        </nav>
        <div className="mt-auto">
          <TimerChip />
        </div>
      </aside>
      <main
        id="main-content"
        ref={main}
        tabIndex={-1}
        className="shell-main min-w-0 flex-1 overflow-auto p-8"
      >
        <SidecarStatus />
        <ProactiveBriefBanner />
        <Outlet />
      </main>
    </div>
  )
}
