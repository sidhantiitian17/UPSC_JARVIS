import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { useCaStudyLinksText } from '../i18n/screens/ca-study-links'
import { Button } from '../components/ui/button'

type Response = components['schemas']['PassageOut']

export function VerifiedPassage({
  sourceId,
  url,
  targetId,
  disabled
}: {
  sourceId: string
  url: string
  targetId: string
  disabled: boolean
}): React.JSX.Element {
  const t = useCaStudyLinksText()
  const [result, setResult] = useState<Response | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )

  async function verify(): Promise<void> {
    const request = ++seq.current
    setResult(null)
    setError(false)
    setBusy(true)
    try {
      const value = await api<Response>('POST', '/current-affairs/related/verify-passage', {
        source_id: sourceId,
        url,
        target_id: targetId
      })
      if (seq.current === request) setResult(value)
    } catch {
      if (seq.current === request) setError(true)
    } finally {
      if (seq.current === request) setBusy(false)
    }
  }

  return (
    <section className="mt-2 space-y-2">
      <Button
        type="button"
        disabled={disabled || busy}
        variant="secondary"
        onClick={() => void verify()}
      >
        {t('verify')}
      </Button>
      {busy && (
        <p role="status" className="text-xs text-muted">
          {t('verifyBusy')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {t('verifyError')}
        </p>
      )}
      {result?.status === 'pending' && (
        <p role="status" className="text-sm text-muted">
          {t('pending')}
        </p>
      )}
      {result?.status === 'verified' && result.passage && (
        <>
          <blockquote className="whitespace-pre-wrap break-words text-sm text-muted">
            {result.passage.quote}
          </blockquote>
          <p className="text-xs text-muted">
            {t('passageMeta', {
              title: result.passage.document_title,
              page: result.passage.page,
              start: result.passage.char_start,
              end: result.passage.char_end
            })}{' '}
            <code className="break-all">{result.passage.document_sha256}</code>
          </p>
          {result.passage.truncated && <p className="text-xs text-muted">{t('truncated')}</p>}
          <p className="text-xs text-muted">{t('passageDisclaimer')}</p>
        </>
      )}
    </section>
  )
}
