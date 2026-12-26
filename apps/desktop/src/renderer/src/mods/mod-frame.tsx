import { useModPackageText } from '../i18n/screens/mod-packages'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { frameKey, useModHost, type RunningMod } from './mod-host-context'
import { disableMod, type FrameSlot, type VisualSlot } from './mod-packages'

const MAX_BAND = 120

function LiveModFrame({
  mod,
  slot,
  title,
  height
}: {
  mod: RunningMod
  slot: FrameSlot
  title: string
  height: number
}): React.JSX.Element {
  const { connect } = useModHost()
  const ref = useRef<HTMLIFrameElement>(null)
  // The parent remounts this component when the code or permissions change.
  const [started] = useState(mod)
  useEffect(() => {
    const frame = ref.current
    if (!frame) return
    const disconnect = connect(started, slot, frame)
    // Load only now, so the first message is never missed.
    frame.src = `jarvis-mod://${started.id}/${started.digest}/frame.html`
    return disconnect
  }, [connect, started, slot])
  return (
    <iframe
      ref={ref}
      title={title}
      // Never add allow-same-origin: it would hand mod code the app's own storage and bridge.
      sandbox="allow-scripts"
      allow=""
      referrerPolicy="no-referrer"
      className="block w-full border-0"
      style={{ height }}
    />
  )
}

/** One slot of one mod, or its own error with a way out. Never throws into the app. */
export function ModFrame({
  mod,
  slot,
  title = mod.manifest.name,
  height = 0
}: {
  mod: RunningMod
  slot: FrameSlot
  title?: string
  height?: number
}): React.JSX.Element {
  const t = useModPackageText()
  const { failures, restart, change } = useModHost()
  const [problem, setProblem] = useState<string | null>(null)
  const failure = failures[frameKey(mod, slot)]
  if (failure === undefined)
    return <LiveModFrame mod={mod} slot={slot} title={t('frameTitle', { title })} height={height} />
  return (
    <div role="alert" className="flex flex-col gap-2 p-3 text-sm">
      <p className="wrap-anywhere">
        <span className="font-semibold">{t('frameStopped', { name: mod.manifest.name })}</span>{' '}
        {failure}
      </p>
      {problem && (
        <p className="text-danger">
          {problem === 'It could not be turned off. Try again on the Mods screen.'
            ? t('frameError')
            : problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={() => restart(mod.id)}
        >
          {t('frameRestart')}
        </Button>
        <Button
          className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={() =>
            void change(disableMod(mod.id)).catch(() =>
              setProblem('It could not be turned off. Try again on the Mods screen.')
            )
          }
        >
          {t('turnOff')}
        </Button>
      </div>
    </div>
  )
}

const PLACE: Record<VisualSlot, string> = {
  band: 'mb-4 flex flex-col gap-2',
  dashboard: 'mt-6 flex max-w-3xl flex-col gap-4',
  side: 'flex w-72 shrink-0 flex-col gap-4 overflow-auto border-l border-line p-3'
}
/** Every running mod that asked for this place. Renders nothing when there is none. */
export function ModSlot({ slot }: { slot: VisualSlot }): React.JSX.Element | null {
  const t = useModPackageText()
  const { mods } = useModHost()
  const panels = mods.flatMap((mod) => {
    const wanted = mod.manifest.slots.find((entry) => entry.slot === slot)
    return wanted ? [{ mod, wanted }] : []
  })
  if (!panels.length) return null
  return (
    <aside aria-label={t(`frame_${slot}`)} className={PLACE[slot]}>
      {panels.map(({ mod, wanted }) => (
        <section
          key={frameKey(mod, slot)}
          aria-label={wanted.title}
          className="overflow-hidden rounded-lg border border-line bg-surface"
        >
          {/* The app writes this line, so a mod cannot pass itself off as the app. */}
          <p className="flex flex-wrap justify-between gap-2 px-3 py-1 text-xs text-muted">
            <span className="min-w-0 [overflow-wrap:anywhere]">{wanted.title}</span>
            <span className="[overflow-wrap:anywhere]">
              {t('modLabel', { name: mod.manifest.name })}
            </span>
          </p>
          <ModFrame
            mod={mod}
            slot={slot}
            title={wanted.title}
            height={slot === 'band' ? Math.min(wanted.height, MAX_BAND) : wanted.height}
          />
        </section>
      ))}
    </aside>
  )
}
