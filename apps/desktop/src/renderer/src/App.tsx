import { HashRouter } from 'react-router-dom'
import { AppRoutes } from './routes'
import { useEffect } from 'react'
import { getSettings } from './api/client'
import { GateProvider } from './gate/gate-host'
import { TimerProvider } from './timer/timer-context'
import { ModHostProvider } from './mods/mod-host'
import { useModsTheme } from './mods/use-mods-theme'
import { LocaleProvider } from './i18n/locale-context'

/** Tell the pet which mode the owner chose, once the service answers. */
function usePetModeSync(): void {
  useEffect(() => {
    let alive = true
    getSettings()
      .then((s) => {
        if (alive) void window.jarvis?.pet?.setMode(s.pet_mode)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
}

function App(): React.JSX.Element {
  usePetModeSync()
  const locale = useModsTheme()
  return (
    <LocaleProvider locale={locale}>
      <TimerProvider>
        <HashRouter>
          <GateProvider>
            <ModHostProvider>
              <AppRoutes />
            </ModHostProvider>
          </GateProvider>
        </HashRouter>
      </TimerProvider>
    </LocaleProvider>
  )
}

export default App
