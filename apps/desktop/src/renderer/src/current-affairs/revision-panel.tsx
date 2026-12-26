import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useCaRevisionText } from '../i18n/screens/ca-revision'
import { useGate } from '../gate/gate-host'

type Prompt = components['schemas']['RevisionPromptOut']
type Check = components['schemas']['RevisionCheckOut']
const PATH = '/current-affairs/revision'

export function RevisionPanel({
  sourceId,
  url
}: {
  sourceId: string
  url: string
}): React.JSX.Element {
  const t = useCaRevisionText()
  const { requestReader } = useGate()
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [choices, setChoices] = useState<Record<number, number>>({})
  const [result, setResult] = useState<Check | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | true | null>(null)
  const ref = { source_id: sourceId, url }
  const questions = prompt?.questions ?? []

  const action = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : true)
    } finally {
      setBusy(false)
    }
  }

  const start = (): void => {
    void action(async () => {
      setPrompt(await api<Prompt>('POST', PATH, ref))
      setResult(null)
      setChoices({})
    })
  }

  const check = (): void => {
    if (
      !prompt?.receipt ||
      questions.length === 0 ||
      !questions.every((_question, index) => choices[index] !== undefined)
    )
      return
    const receipt = prompt.receipt
    void action(async () =>
      setResult(
        await api<Check>('POST', `${PATH}/check`, {
          ...ref,
          receipt,
          choices: questions.map((_question, index) => choices[index])
        })
      )
    )
  }

  const repeat = (): void => {
    if (result?.status !== 'checked' || !prompt?.receipt) return
    const receipt = prompt.receipt
    void action(async () => {
      setPrompt(null)
      setResult(null)
      setChoices({})
      setPrompt(await api<Prompt>('POST', `${PATH}/repeat`, { ...ref, receipt }))
    })
  }

  const pending = result?.pending_reason ?? prompt?.pending_reason
  const canCheck =
    !!prompt?.receipt &&
    questions.length > 0 &&
    questions.every((_question, index) => choices[index] !== undefined)

  return (
    <section className="mt-3 rounded-lg border border-line p-3" aria-label={t('linkedRegion')}>
      <h3 className="font-semibold">{t('linkedTitle')}</h3>
      <p className="mt-1 text-sm text-muted">{t('linkedHelp')}</p>
      <Button className="mt-3" type="button" variant="secondary" disabled={busy} onClick={start}>
        {t('linkedStart')}
      </Button>
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error === true ? t('linkedError') : error}
        </p>
      )}
      {pending && (
        <p className="mt-2 text-sm text-muted" role="status">
          {pending === 'not_enough_exact_text' ? t('pendingText') : t('pendingEdition')}
        </p>
      )}
      {prompt?.status === 'ready' && !pending && (
        <div className="mt-3 space-y-3">
          {questions.map((question, index) => (
            <fieldset
              key={question.stem}
              className="rounded-lg border border-line p-3"
              disabled={busy || !!result}
            >
              <legend className="text-sm font-medium">{question.stem}</legend>
              <div className="space-y-1">
                {question.options.map((option, choice) => (
                  <label key={option} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={`revision-${prompt.receipt}-${index}`}
                      checked={choices[index] === choice}
                      onChange={() => setChoices((previous) => ({ ...previous, [index]: choice }))}
                    />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {!result && (
            <Button type="button" disabled={busy || !canCheck} onClick={check}>
              {t('linkedCheck')}
            </Button>
          )}
          {result?.status === 'checked' && (
            <div className="space-y-3">
              <ol aria-label={t('checkedList')} className="space-y-2">
                {(result.items ?? []).map((item) => (
                  <li
                    key={`${item.chunk_id}-${item.char_start}`}
                    className="rounded-lg border border-line p-3 text-sm"
                  >
                    <p className="font-semibold">
                      {t(item.correct ? 'matches' : 'sourceAnswer', { answer: item.answer })}
                    </p>
                    <blockquote className="my-2 whitespace-pre-wrap break-words text-muted">
                      {item.excerpt}
                    </blockquote>
                    <p className="text-xs text-muted">
                      {t('page', { title: item.document_title, page: item.page })}{' '}
                      <span title={item.document_sha256}>
                        {t('pdfEdition', { digest: item.document_sha256.slice(0, 12) })}
                      </span>
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        requestReader({ documentId: item.document_id, page: item.page })
                      }
                    >
                      {t('openSource', { page: item.page })}
                    </Button>
                  </li>
                ))}
              </ol>
              <Button type="button" variant="secondary" disabled={busy} onClick={repeat}>
                {t('repeat')}
              </Button>
              <p className="text-xs text-muted">{t('noSchedule')}</p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
