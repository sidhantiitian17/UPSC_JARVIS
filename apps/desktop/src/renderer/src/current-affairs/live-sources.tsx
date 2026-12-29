import { useEffect, useRef, useState } from 'react'
import {
  checkCurrentAffairsSources,
  switchCurrentAffairsSource,
  type CurrentAffairsRegistry,
  type CurrentAffairsSource
} from '../api/current-affairs'
import { ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { caNotice, caNoticeText, useCaText, type CaNotice } from '../i18n/screens/ca-core'

const link = 'font-medium underline decoration-line underline-offset-4 hover:decoration-current'
const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata'
})
const at = (value: string | null, absent: string): string =>
  value ? `${when.format(new Date(value))} IST` : absent

type Props = {
  sources: readonly CurrentAffairsSource[]
  onRegistry: (registry: CurrentAffairsRegistry) => void
  onChecked: () => void
}

export function LiveSources(props: Props): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain || props.sources.length === 0) return null
  return <LiveSourcesCurrent key={privacyRevision} {...props} />
}

function LiveSourcesCurrent({ sources, onRegistry, onChecked }: Props): React.JSX.Element {
  const t = useCaText()
  const [asking, setAsking] = useState('')
  const [termsRead, setTermsRead] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<CaNotice>('')
  const [message, setMessage] = useState<CaNotice>('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const checkable = sources.filter((source) => source.kind !== 'manual')
  const manual = sources.filter((source) => source.kind === 'manual')
  const on = checkable.filter((source) => source.live.enabled)

  async function run(
    name: string,
    work: () => Promise<CurrentAffairsRegistry>,
    done: (registry: CurrentAffairsRegistry) => void
  ): Promise<void> {
    if (busy) return
    setBusy(name)
    setError('')
    setMessage('')
    try {
      const registry = await work()
      if (!mounted.current) return
      onRegistry(registry)
      done(registry)
    } catch (failure) {
      if (!mounted.current) return
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : caNotice('liveError'))
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  const turn = (source: CurrentAffairsSource, enabled: boolean): void =>
    void run(
      source.id,
      () => switchCurrentAffairsSource(source.id, enabled, enabled && termsRead),
      () => {
        setAsking('')
        setTermsRead(false)
        setMessage(
          enabled
            ? caNotice('turnedOn', { name: source.name })
            : caNotice('turnedOff', { name: source.name })
        )
      }
    )

  const check = (): void => {
    const before = new Map(on.map((source) => [source.id, source.live.last_attempt]))
    void run('check', checkCurrentAffairsSources, (registry) => {
      const live = registry.sources.filter((source) => source.live.enabled)
      const visited = live.filter((source) => source.live.last_attempt !== before.get(source.id))
      const failed = visited.filter((source) => source.live.error).length
      const fresh = visited.reduce((sum, source) => sum + source.live.new_items, 0)
      setMessage(
        visited.length === 0
          ? caNotice('nothingChecked')
          : caNotice(failed ? 'checkedProblems' : 'checked', {
              fresh,
              visited: visited.length,
              failed
            })
      )
      onChecked()
    })
  }

  return (
    <Card role="region" aria-label={t('liveTitle')} className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('liveTitle')}</h2>
          <p className="mt-1 text-sm text-muted">{t('liveHelp')}</p>
        </div>
        <Button variant="primary" disabled={!!busy || on.length === 0} onClick={check}>
          {busy === 'check' ? t('checking') : t('checkNow')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {caNoticeText(t, error)}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-muted">
          {caNoticeText(t, message)}
        </p>
      )}
      <ul className="divide-y divide-line">
        {checkable.map((source) => (
          <li key={source.id} className="space-y-2 py-3 text-sm" aria-label={source.name}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 font-medium">
                {source.name} · {source.live.enabled ? t('on') : t('off')}
                {source.headline_only &&
                  ` · ${t('headlineOnly')}${
                    source.check_every_days >= 365
                      ? ` · ${t('yearly')}`
                      : source.check_every_days > 1
                        ? ` · ${t('everyDays', { days: source.check_every_days })}`
                        : ''
                  }`}
              </p>
              {!source.live.approved ? (
                <span>{t('approvalNeeded')}</span>
              ) : source.live.enabled ? (
                <Button disabled={!!busy} onClick={() => turn(source, false)}>
                  {t('turnOff', { name: source.name })}
                </Button>
              ) : (
                <Button
                  disabled={!!busy}
                  aria-expanded={asking === source.id}
                  onClick={() => {
                    setAsking(asking === source.id ? '' : source.id)
                    setTermsRead(false)
                  }}
                >
                  {asking === source.id ? t('cancel') : t('startTurnOn', { name: source.name })}
                </Button>
              )}
            </div>
            {(source.live.enabled || source.live.last_attempt) && (
              <p className="text-xs text-muted">
                {t('lastSuccess', { when: at(source.live.last_success, t('never')) })}
                {source.live.skipped > 0 && ` · ${t('skipped', { count: source.live.skipped })}`}
              </p>
            )}
            {source.live.error && (
              <p className="break-words text-xs text-danger">
                {t('lastProblem', { error: source.live.error })}
              </p>
            )}
            {asking === source.id && (
              <div className="space-y-2 rounded-lg border border-line p-3">
                <p className="text-muted">{source.licence_note}</p>
                {source.copyright_url && (
                  <a
                    className={link}
                    href={source.copyright_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('openTerms')}
                  </a>
                )}
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={termsRead}
                    disabled={!!busy}
                    onChange={(event) => setTermsRead(event.target.checked)}
                  />
                  {t('termsConsent', { name: source.name })}
                </label>
                <Button
                  variant="primary"
                  disabled={!termsRead || !!busy}
                  onClick={() => turn(source, true)}
                >
                  {t('turnOn')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {manual.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            {t('manualCount', { count: manual.length })}
          </summary>
          <p className="mt-2 text-xs text-muted">{t('manualHelp')}</p>
          <ul className="mt-2 space-y-2">
            {manual.map((source) => (
              <li key={source.id}>
                <a
                  className={link}
                  href={source.catalogue_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {source.name}
                </a>
                <p className="text-xs text-muted">{source.licence_note}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
