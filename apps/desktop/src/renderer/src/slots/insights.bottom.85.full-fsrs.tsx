import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useFsrsFullText } from '../i18n/screens/fsrs-full'

type View = components['schemas']['FullView']
export default function FullFsrs(): React.JSX.Element {
  const { privacyRevision, privacyPending, privacyUncertain } = useGate()
  if (privacyPending || privacyUncertain) return <></>
  return <FullWorkspace key={privacyRevision} />
}
function FullWorkspace(): React.JSX.Element {
  const t = useFsrsFullText()
  const [value, setValue] = useState<View>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  const pending = useRef(true)
  useEffect(() => {
    alive.current = true
    void api<View>('GET', '/review/personal/full')
      .then((result) => {
        if (alive.current) setValue(result)
      })
      .catch(() => {
        if (alive.current) setFailed(true)
      })
      .finally(() => {
        pending.current = false
        if (alive.current) setBusy(false)
      })
    return () => {
      alive.current = false
    }
  }, [])
  const run = (action: 'preview' | 'apply' | 'rollback'): void => {
    if (pending.current || (action === 'apply' && !value?.receipt)) return
    const receipt = action === 'apply' ? value?.receipt : undefined
    pending.current = true
    setBusy(true)
    setFailed(false)
    setValue(undefined)
    void api<View>('POST', '/review/personal/full', { action, ...(receipt ? { receipt } : {}) })
      .then((result) => {
        if (alive.current) setValue(result)
      })
      .catch(() => {
        if (alive.current) setFailed(true)
      })
      .finally(() => {
        pending.current = false
        if (alive.current) setBusy(false)
      })
  }
  const score = (n: number | null | undefined): string => (n == null ? '—' : n.toFixed(5))
  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-semibold">{t('title')}</h2>
      <p>{t('intro')}</p>
      <p className="text-sm text-muted">{t('caution')}</p>
      {busy && <p role="status">{t('busy')}</p>}
      {failed && <p role="alert">{t('failed')}</p>}
      {value && (
        <>
          <p className="text-sm">{value.reason}</p>
          <p>{t('counts', { train: value.train_cards ?? 0, test: value.heldout_cards ?? 0 })}</p>
          {value.parameters && (
            <>
              <p>
                {t('summary', {
                  default: score(value.default_loss),
                  current: score(value.current_loss),
                  candidate: score(value.candidate_loss)
                })}
              </p>
              <p>
                {t('brier', {
                  default: score(value.default_brier),
                  current: score(value.current_brier),
                  candidate: score(value.candidate_brier)
                })}
              </p>
              <details>
                <summary>{t('weights')}</summary>
                <code className="break-words">{value.parameters.join(', ')}</code>
              </details>
            </>
          )}
          {value.active ? (
            <p>{t('active')}</p>
          ) : value.receipt ? (
            <p>{t('ready')}</p>
          ) : (
            <p>{t('noFit')}</p>
          )}
        </>
      )}
      {value?.active ? (
        <Button disabled={busy} onClick={() => run('rollback')}>
          {t('rollback')}
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => run('preview')}>
            {t('preview')}
          </Button>
          {value?.receipt && (
            <Button disabled={busy} onClick={() => run('apply')}>
              {t('apply')}
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}
