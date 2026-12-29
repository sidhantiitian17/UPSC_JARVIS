import { HashRouter } from 'react-router-dom'
import { AppRoutes } from './routes'
import { useEffect } from 'react'
import { getSettings } from './api/client'
import { GateProvider } from './gate/gate-host'
import { SETTINGS_CHANGED, TimerProvider } from './timer/timer-context'
import { ModHostProvider } from './mods/mod-host'
import { useLookPictures } from './look/use-look-pictures'
import { AppZoom } from './look/app-zoom'
import { WindowButtons } from './look/window-buttons'
import { useModsTheme } from './mods/use-mods-theme'
import { LocaleProvider } from './i18n/locale-context'
import { BackgroundProgressProvider } from './background-progress/progress-context'

/** Tell the pet which mode the owner chose, once the service answers. */
function usePetModeSync(): void {
  useEffect(() => {
    let alive = true
    const sync = (): void => {
      getSettings()
        .then((s) => {
          if (alive) void window.jarvis?.pet?.setMode(s.pet_mode)
        })
        .catch(() => undefined)
    }
    sync()
    window.addEventListener(SETTINGS_CHANGED, sync)
    return () => {
      alive = false
      window.removeEventListener(SETTINGS_CHANGED, sync)
    }
  }, [])
}

function App(): React.JSX.Element {
  usePetModeSync()
  const locale = useModsTheme()
  useLookPictures()
  return (
    <LocaleProvider locale={locale}>
      <TimerProvider>
        <BackgroundProgressProvider>
          <HashRouter>
            <AppZoom />
            <GateProvider>
              <ModHostProvider>
                <AppRoutes />
              </ModHostProvider>
            </GateProvider>
          </HashRouter>
          <WindowButtons />
        </BackgroundProgressProvider>
      </TimerProvider>
    </LocaleProvider>
  )
}

export default App
