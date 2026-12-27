import { useLocation } from 'react-router-dom'

/** Screens where nothing may stand behind the text: books, the study browser, a single question. */
const QUIET = ['study', 'browser', 'pyq']

/**
 * What lies behind the page: on Today the photo and the emblem, elsewhere only a faint emblem.
 * Drawn by looks.css, which also leaves out what the owner's PC has no picture for.
 */
export function LookBackdrop({ focused }: { focused: boolean }): React.JSX.Element | null {
  const screen = useLocation().pathname.split('/')[1]
  if (focused || QUIET.includes(screen)) return null
  return (
    <div
      aria-hidden="true"
      className="look-backdrop"
      data-on={screen === 'today' ? 'today' : 'work'}
    >
      <div className="look-photo" />
      <div className="look-emblem" />
    </div>
  )
}
