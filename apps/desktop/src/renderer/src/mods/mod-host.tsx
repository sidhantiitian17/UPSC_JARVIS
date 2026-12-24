import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTimer } from '../timer/timer-context'
import { ModBridge } from './mod-bridge'
import { ModCommandBar } from './mod-command-bar'
import { ModFrame } from './mod-frame'
import {
  frameKey,
  ModHostContext,
  type LiveFrame,
  type ModHost,
  type RunningMod
} from './mod-host-context'
import {
  frameSlots,
  listMods,
  modCommands,
  MODS_CHANGED,
  readModStorage,
  reportModError,
  runningMods,
  writeModStorage,
  type FrameSlot,
  type ModCommand,
  type ModsView
} from './mod-packages'
import { modPlan, modProgress, modTheme, modTimer, modToday } from './mod-services'

const PING_MS = 5000
const TOAST_MS = 6000
const COMMAND_GRACE_MS = 10_000

type Toast = { id: number; from: string; text: string }

/** Owns every mod frame's connection. A failed load only means that no mod runs. */
export function ModHostProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const timer = useTimer()
  const [view, setView] = useState<ModsView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [failures, setFailures] = useState<Record<string, string>>({})
  const [toasts, setToasts] = useState<Toast[]>([])
  const [commandBar, setCommandBar] = useState(false)
  const live = useRef(new Set<LiveFrame>())
  const commandAt = useRef(new Map<string, number>())
  const nextToast = useRef(1)
  const generation = useRef(0)
  const latest = useRef({ navigate, timer: timer.state })
  useEffect(() => {
    latest.current = { navigate, timer: timer.state }
  }, [navigate, timer.state])

  const refresh = useCallback(async () => {
    const ticket = ++generation.current
    try {
      const next = await listMods()
      if (generation.current !== ticket) return
      setView(next)
      setLoadError(null)
    } catch {
      if (generation.current === ticket) setLoadError('The mods list could not be read.')
    }
  }, [])
  const change = useCallback(async (action: Promise<ModsView>) => {
    const next = await action
    generation.current++
    setView(next)
    setLoadError(null)
    return next
  }, [])

  useEffect(() => {
    const reload = (): void => void refresh()
    // Deferred so that the first read is not a state update inside this effect.
    const first = setTimeout(reload)
    window.addEventListener(MODS_CHANGED, reload)
    return () => {
      clearTimeout(first)
      window.removeEventListener(MODS_CHANGED, reload)
    }
  }, [refresh])

  useEffect(() => {
    const observer = new MutationObserver(() => {
      const theme = modTheme()
      for (const { bridge } of live.current) bridge.event('theme', theme)
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-theme', 'data-app-text-scale']
    })
    return () => observer.disconnect()
  }, [])

  const toast = useCallback((from: string, text: string) => {
    const id = nextToast.current++
    setToasts((all) => [...all, { id, from, text }].slice(-3))
    setTimeout(() => setToasts((all) => all.filter((entry) => entry.id !== id)), TOAST_MS)
  }, [])

  const connect = useCallback(
    (mod: RunningMod, slot: FrameSlot, frame: HTMLIFrameElement) => {
      const { id, digest, manifest } = mod
      let reported = false
      const report = (message: string): void => {
        if (reported) return
        reported = true
        void reportModError(id, digest, message)
          .then(refresh)
          .catch(() => undefined)
      }
      const mayNavigate = (): boolean =>
        !frame.closest('[inert]') &&
        (document.activeElement === frame ||
          Date.now() - (commandAt.current.get(id) ?? -Infinity) < COMMAND_GRACE_MS)
      const bridge = new ModBridge({
        id,
        version: manifest.version,
        slot,
        granted: mod.granted,
        theme: modTheme,
        services: {
          today: modToday,
          plan: modPlan,
          progress: modProgress,
          timer: () => modTimer(latest.current.timer, Date.now()),
          navigate: (screen) => {
            if (!mayNavigate()) return false
            latest.current.navigate(`/${screen}`)
            return true
          },
          toast: (text) => toast(manifest.name, text),
          storageGet: async (key) => {
            const { values } = await readModStorage(id)
            return Object.hasOwn(values, key) ? values[key] : null
          },
          storageSet: async (key, value) => {
            await writeModStorage(id, key, value)
            for (const other of live.current)
              if (other.modId === id) other.bridge.event('storage', { key })
          }
        },
        // The frame has an opaque origin, so there is no origin to name. Main only lets it show
        // this mod's own page, and nothing secret is ever posted.
        post: (message) => frame.contentWindow?.postMessage(message, '*'),
        onReady: () => undefined,
        onError: report,
        onFatal: (message) => {
          reported = false
          report(message)
          setFailures((all) => ({ ...all, [frameKey(mod, slot)]: message }))
          if (slot === 'background') toast(manifest.name, 'Stopped after an error. See Mods.')
        }
      })
      const entry: LiveFrame = { modId: id, slot, bridge }
      const listen = (event: MessageEvent): void => {
        if (event.source && event.source === frame.contentWindow) bridge.handle(event.data)
      }
      live.current.add(entry)
      window.addEventListener('message', listen)
      const pings = setInterval(() => bridge.ping(), PING_MS)
      return () => {
        bridge.close()
        clearInterval(pings)
        window.removeEventListener('message', listen)
        live.current.delete(entry)
      }
    },
    [refresh, toast]
  )

  const restart = useCallback((modId: string) => {
    setFailures((all) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${modId}|`)))
    )
  }, [])

  const runCommand = useCallback((command: ModCommand, args: string) => {
    const target = [...live.current].find(
      (entry) => entry.modId === command.modId && entry.slot === 'background'
    )
    if (!target?.bridge.isReady) return `${command.modName} is not running yet.`
    commandAt.current.set(command.modId, Date.now())
    target.bridge.event('command', { name: command.name, args })
    return null
  }, [])

  const openCommands = useCallback(() => setCommandBar(true), [])
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const open = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      // A recall gate or privacy question makes the app behind it inert; commands wait too.
      if (event.key.toLowerCase() !== 'k' || host.current?.closest('[inert]')) return
      event.preventDefault()
      setCommandBar(true)
    }
    document.addEventListener('keydown', open)
    return () => document.removeEventListener('keydown', open)
  }, [])

  const mods = useMemo(() => runningMods(view), [view])
  const value = useMemo<ModHost>(
    () => ({
      view,
      loadError,
      mods,
      commands: modCommands(view),
      failures,
      refresh,
      change,
      restart,
      runCommand,
      openCommands,
      connect
    }),
    [view, loadError, mods, failures, refresh, change, restart, runCommand, openCommands, connect]
  )

  return (
    <ModHostContext.Provider value={value}>
      {children}
      <div ref={host}>
        {commandBar && <ModCommandBar onClose={() => setCommandBar(false)} />}
        <div hidden>
          {mods
            .filter((mod) => frameSlots(mod.manifest).includes('background'))
            .map((mod) => (
              <ModFrame key={frameKey(mod, 'background')} mod={mod} slot="background" />
            ))}
        </div>
        <div role="status" className="fixed right-4 bottom-4 z-40 flex w-80 flex-col gap-2">
          {toasts.map((entry) => (
            <div
              key={entry.id}
              className="rounded-lg border border-line bg-surface-2 p-3 text-sm wrap-anywhere"
            >
              <p className="text-xs text-muted">Mod: {entry.from}</p>
              <p>{entry.text}</p>
            </div>
          ))}
        </div>
      </div>
    </ModHostContext.Provider>
  )
}
