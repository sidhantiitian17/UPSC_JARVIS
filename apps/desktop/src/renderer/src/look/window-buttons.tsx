import { Minus, Plus, X } from 'lucide-react'
import type { WindowButton } from '@jarvis/shared/src/ipc-ext/window-buttons'
import { useLocale } from '../i18n/locale-context'

const BUTTONS = [
  ['close', 'windowClose', X],
  ['minimise', 'windowMinimise', Minus],
  ['full-size', 'windowFullSize', Plus]
] as const satisfies readonly (readonly [WindowButton, string, unknown])[]

/** The three round buttons, above every screen and dialog so the window can always be closed. */
export function WindowButtons(): React.JSX.Element | null {
  const { locale, t } = useLocale()
  const press = window.jarvis?.ext?.['window-buttons']?.press
  if (!press) return null
  return (
    <div role="group" lang={locale} aria-label={t('windowButtons')} className="window-buttons">
      {BUTTONS.map(([button, name, Icon]) => (
        <button
          key={button}
          type="button"
          data-button={button}
          aria-label={t(name)}
          title={t(name)}
          onClick={() => void press(button).catch(() => undefined)}
        >
          <span>
            <Icon aria-hidden size={9} strokeWidth={3} />
          </span>
        </button>
      ))}
    </div>
  )
}
