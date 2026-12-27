import { useLocale } from '../i18n/locale-context'
import { MAINS_MESSAGES, type MainsMessageKey } from '../i18n/screens/mains'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Rubric = components['schemas']['MainsRubricOut'] & { late_penalty_pct?: number }

const inputs = (rubric: Rubric): Record<string, string> =>
  Object.fromEntries(rubric.criteria.map(({ id, weight }) => [id, String(weight)]))

export function RubricEditor(): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_MESSAGES, locale, key, vars)
  const [rubric, setRubric] = useState<Rubric | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [penalty, setPenalty] = useState('0')
  const [validated, setValidated] = useState<Rubric | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const [error, setError] = useState<MainsMessageKey | ''>('')
  const [notice, setNotice] = useState<MainsMessageKey | ''>('')

  useEffect(() => {
    let mounted = true
    void api<Rubric>('GET', '/mains/rubric')
      .then((next) => {
        if (!mounted) return
        setRubric(next)
        setValues(inputs(next))
        setPenalty(String(next.late_penalty_pct ?? 0))
        setValidated(null)
      })
      .catch(() => {
        if (mounted) setError('rubricLoadError')
      })
    return () => {
      mounted = false
    }
  }, [loadKey])

  const weights = Object.fromEntries(
    Object.entries(values).map(([id, value]) => [id, Number(value)])
  )
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0)
  const valid =
    penalty.trim() !== '' &&
    Number.isInteger(Number(penalty)) &&
    Number(penalty) >= 0 &&
    Number(penalty) <= 25 &&
    total === 100 &&
    Object.values(weights).every(
      (weight) => Number.isInteger(weight) && weight >= 1 && weight <= 100
    )

  const proposalMatches = (proposal: Rubric): boolean =>
    !!rubric &&
    proposal.revision === rubric.revision &&
    proposal.late_penalty_pct === Number(penalty) &&
    proposal.criteria.length === rubric.criteria.length &&
    proposal.criteria.every(({ id, weight }) => weights[id] === weight)

  const preview = async (): Promise<void> => {
    if (!rubric || !valid || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    setValidated(null)
    try {
      const next = await api<Rubric>('POST', '/mains/rubric/preview', {
        revision: rubric.revision,
        weights,
        late_penalty_pct: Number(penalty)
      })
      if (!proposalMatches(next)) throw new Error('Rubric preview mismatch')
      setValidated(next)
    } catch {
      setError('rubricPreviewError')
    } finally {
      setBusy(false)
    }
  }

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!rubric || !valid || busy || !validated || !proposalMatches(validated)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await api<Rubric>('PUT', '/mains/rubric', {
        revision: validated.revision,
        weights,
        late_penalty_pct: Number(penalty)
      })
      setRubric(next)
      setValues(inputs(next))
      setPenalty(String(next.late_penalty_pct ?? 0))
      setValidated(null)
      setNotice('rubricSaved')
    } catch (err) {
      setValidated(null)
      setError(err instanceof ApiError && err.status === 409 ? 'rubricChanged' : 'rubricSaveError')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="text-xl font-semibold">{m('rubricHeading')}</h2>
      <p className="mt-1 text-sm text-muted">{m('rubricIntro')}</p>
      {error && (
        <p role="alert" className="mt-3 text-sm">
          {m(error)}
        </p>
      )}
      {error && (
        <Button
          className="mt-2"
          variant="secondary"
          type="button"
          onClick={() => {
            setError('')
            setLoadKey((key) => key + 1)
          }}
        >
          {m('rubricReload')}
        </Button>
      )}
      {!rubric && !error && (
        <p role="status" className="mt-3 text-sm">
          {m('rubricLoading')}
        </p>
      )}
      {rubric && (
        <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void save(event)}>
          {rubric.criteria.map((criterion) => (
            <div
              className="flex items-center justify-between gap-3 border-b border-line pb-3"
              key={criterion.id}
            >
              <label className="text-sm" htmlFor={`mains-weight-${criterion.id}`}>
                <span className="font-semibold">{criterion.title}</span>
                <span className="block text-muted" id={`mains-guide-${criterion.id}`}>
                  {criterion.guide}
                </span>
              </label>
              <input
                id={`mains-weight-${criterion.id}`}
                aria-label={criterion.title}
                aria-describedby={`mains-guide-${criterion.id}`}
                className="w-20 rounded-lg border border-line bg-surface px-2 py-1.5 text-right tabular-nums"
                type="number"
                min={1}
                max={100}
                step={1}
                value={values[criterion.id] ?? ''}
                disabled={busy}
                onChange={(event) => {
                  setValidated(null)
                  setNotice('')
                  setValues((previous) => ({ ...previous, [criterion.id]: event.target.value }))
                }}
              />
            </div>
          ))}
          <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {m('rubricPenalty')}
            <input
              aria-label={m('rubricPenalty')}
              type="number"
              min={0}
              max={25}
              step={1}
              disabled={busy}
              className="w-20 rounded-lg border border-line bg-surface px-2 py-1.5 text-right"
              value={penalty}
              onChange={(event) => {
                setPenalty(event.target.value)
                setValidated(null)
                setNotice('')
              }}
            />
          </label>
          <p className="text-sm text-muted">{m('rubricPenaltyNote')}</p>
          {validated && (
            <p role="status">
              {m('rubricValidated', {
                penalty: validated.late_penalty_pct === undefined ? '' : validated.late_penalty_pct
              })}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted">
              {m('rubricTotal', { total, revision: rubric.revision })}
            </p>
            <Button onClick={() => void preview()} disabled={!valid || busy}>
              {m('rubricPreview')}
            </Button>
            <Button
              type="submit"
              variant="secondary"
              disabled={!valid || busy || !validated || !proposalMatches(validated)}
            >
              {m('rubricSave')}
            </Button>
          </div>
          {notice && (
            <p role="status" className="text-sm">
              {m(notice)}
            </p>
          )}
        </form>
      )}
    </Card>
  )
}
