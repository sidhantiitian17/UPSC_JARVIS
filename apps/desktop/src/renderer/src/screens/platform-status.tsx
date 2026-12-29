import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'
import { AppUpdatePanel } from './app-update-panel'

type Status = components['schemas']['PlatformStatus']
type Item = components['schemas']['WrongItem']

const releases = {
  'UPSC JARVIS': 'sidhantiitian17/UPSC_JARVIS',
  OpenPets: 'OpenPetsHQ/openpets',
  Ollama: 'ollama/ollama',
  OmniRoute: 'diegosouzapw/OmniRoute'
}

export function ReportWrong({
  kind,
  target,
  disabled,
  onReported
}: Item & {
  disabled?: boolean
  onReported?: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [state, setState] = useState<'ready' | 'saving' | 'reported' | 'error'>('ready')
  async function report(): Promise<void> {
    setState('saving')
    try {
      await api('POST', '/platform/reports', { kind, target })
      setState('reported')
      onReported?.()
    } catch {
      setState('error')
    }
  }
  return state === 'reported' ? (
    <span role="status">{copy('reportDone')}</span>
  ) : (
    <span className="text-xs">
      <button
        type="button"
        className="text-muted underline underline-offset-4"
        disabled={disabled || state === 'saving'}
        onClick={() => void report()}
      >
        {copy('reportWrong')}
      </button>
      {state === 'error' && <span role="alert"> {copy('reportError')}</span>}
    </span>
  )
}

export function PlatformStatus(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [data, setData] = useState<Status>()
  const [error, setError] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    void api<Status>('GET', '/platform')
      .then((result) => {
        if (live) {
          setData(result)
          setError(false)
        }
      })
      .catch(() => {
        if (live) setError(true)
      })
    return () => {
      live = false
    }
  }, [reload])
  async function fixed(id: number): Promise<void> {
    try {
      await api('POST', '/platform/reports/' + id + '/fixed')
      setReload((n) => n + 1)
    } catch {
      setError(true)
    }
  }
  const providers = new Set([
    ...Object.keys(data?.limits ?? {}),
    ...Object.keys(data?.today ?? {}),
    ...(data?.usage.filter((row) => row.calls > 0).map((row) => row.provider) ?? [])
  ])
  return (
    <Card className="space-y-4">
      <header className="flex items-center justify-between">
        <h2 className="font-semibold">{copy('platformHeading')}</h2>
        <Button onClick={() => setReload((n) => n + 1)}>{copy('platformRefresh')}</Button>
      </header>
      {error && <p role="alert">{copy('platformError')}</p>}
      {!data && !error && <p role="status">{copy('platformLoading')}</p>}
      {data && (
        <>
          <section className="space-y-2 text-sm">
            <h3 className="font-medium">{copy('platformUsage')}</h3>
            {[...providers].map((name) => (
              <div className="flex justify-between border-b border-line py-1" key={name}>
                <span>{name}</span>
                <span className="tabular-nums">
                  {copy('platformCalls', {
                    used: data.today[name] ?? 0,
                    limit: data.limits[name] ?? copy('platformUnlimited')
                  })}
                </span>
              </div>
            ))}
            <p className="text-xs text-muted">{copy('platformReset')}</p>
            {data.usage.length === 0 ? (
              <p>{copy('platformNoUsage')}</p>
            ) : (
              <div className="max-h-60 overflow-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="sticky top-0 bg-surface">
                    <tr>
                      {(
                        [
                          'platformDay',
                          'platformProvider',
                          'platformTask',
                          'platformCallsColumn',
                          'platformTokens',
                          'platformHits'
                        ] as const
                      ).map((label) => (
                        <th className="p-2" key={label}>
                          {copy(label)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.usage.map((row) => (
                      <tr
                        key={JSON.stringify([row.day, row.provider, row.task])}
                        className="border-t border-line"
                      >
                        {[row.day, row.provider, row.task, row.calls, row.tokens, row.hits].map(
                          (value, i) => (
                            <td className="p-2" key={i}>
                              {value}
                            </td>
                          )
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="text-sm">
            <h3 className="font-medium">{copy('platformVersions')}</h3>
            <p className="text-xs text-muted">{copy('platformNoInstall')}</p>
            {Object.entries(releases).map(([name, repo]) => (
              <div key={name} className="grid grid-cols-3 gap-2 border-b border-line py-2">
                <span>{name}</span>
                <span>
                  {(name === 'UPSC JARVIS'
                    ? import.meta.env.JARVIS_VERSION
                    : data.versions[name]) ?? copy('platformUndetected')}
                </span>
                <a
                  className="text-right underline"
                  aria-label={copy('platformUpgradeAria', { name })}
                  target="_blank"
                  rel="noopener noreferrer"
                  href={'https://github.com/' + repo + '/releases'}
                >
                  {copy('platformUpgrade')}
                </a>
              </div>
            ))}
          </section>
          <AppUpdatePanel />
          <section className="text-sm">
            <h3 className="font-medium">
              {copy('platformPaused', { count: data.reports.length })}
            </h3>
            {data.reports.length > 0 && (
              <p className="text-xs text-muted">{copy('platformConfirmCaution')}</p>
            )}
            {data.reports.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-2 py-2">
                <span className="break-all">
                  {item.kind} · {item.target}
                </span>
                <Button onClick={() => void fixed(item.id)}>{copy('platformFixed')}</Button>
              </div>
            ))}
          </section>
        </>
      )}
    </Card>
  )
}
