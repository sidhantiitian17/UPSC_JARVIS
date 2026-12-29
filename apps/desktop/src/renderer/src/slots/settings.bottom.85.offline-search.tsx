import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useOfflineSearchText } from '../i18n/screens/offline-search'

type Index = components['schemas']['IndexStatus']
export default function OfflineSearchSettings(): React.JSX.Element {
  const t = useOfflineSearchText()
  const [status, setStatus] = useState<Index | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const check = (): void => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setStatus(null)
    setFailed(false)
    void api<Index>('GET', '/ask/related-index')
      .then((value) => {
        if (alive.current) setStatus(value)
      })
      .catch(() => {
        if (alive.current) setFailed(true)
      })
      .finally(() => {
        pending.current = false
        if (alive.current) setBusy(false)
      })
  }
  return (
    <section
      aria-label={t('title')}
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5"
    >
      <h2 className="font-semibold">{t('title')}</h2>
      <p>{t('fallback')}</p>
      <ul className="text-sm">
        <li>
          {t('recommendation')} — <code>JARVIS_LOCAL_ONNX_MODEL=e5-small-fp32</code>
        </li>
        <li>
          {t('alternative')} — <code>JARVIS_LOCAL_ONNX_MODEL=minilm-avx2-int8</code>
        </li>
      </ul>
      <p>{t('setup')}</p>
      <p>{t('directory')}</p>
      <p>{t('caveat')}</p>
      <Button type="button" disabled={busy} onClick={check}>
        {t('check')}
      </Button>
      {busy && <p role="status">{t('busy')}</p>}
      {failed && <p role="alert">{t('failed')}</p>}
      {status && (
        <div role="status">
          <p>
            {t(
              !status.model_fingerprint
                ? 'noModel'
                : status.over_budget
                  ? 'tooLarge'
                  : status.ready
                    ? 'ready'
                    : 'incomplete'
            )}
          </p>
          <p>{t('progress', { n: status.processed_chunks, total: status.total_chunks })}</p>
        </div>
      )}
    </section>
  )
}
