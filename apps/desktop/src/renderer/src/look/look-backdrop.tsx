import { useLocation } from 'react-router-dom'

/**
 * What lies behind every page: the look's own light, the academy and the emblem. Drawn by looks.css, which
 * also leaves out what the owner's PC has no picture for. `quiet` is only the light: distraction-free mode
 * and a single question. The Agent chat has the whole picture behind it, in full screen too. A screen with something open to read says so itself with the class `look-quiet`.
 */
export function LookBackdrop({ focused }: { focused: boolean }): React.JSX.Element {
  const [, screen, inside] = useLocation().pathname.split('/')
  const chat = screen === 'agent'
  const quiet = !chat && (focused || (screen === 'pyq' && Boolean(inside)))
  return (
    <div
      aria-hidden="true"
      className="look-backdrop"
      data-on={quiet ? 'quiet' : chat ? 'chat' : screen === 'today' ? 'today' : 'work'}
    >
      <div className="look-photo" />
      <div className="look-emblem" />
    </div>
  )
}
