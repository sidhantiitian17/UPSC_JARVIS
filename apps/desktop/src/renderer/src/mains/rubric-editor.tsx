import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Rubric = components['schemas']['MainsRubricOut'] & { late_penalty_pct?: number }

const inputs = (rubric: Rubric): Record<string, string> =>
  Object.fromEntries(rubric.criteria.map(({ id, weight }) => [id, String(weight)]))

export function RubricEditor(): React.JSX.Element {
  const [rubric, setRubric] = useState<Rubric | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [penalty, setPenalty] = useState('0')
  const [validated, setValidated] = useState<Rubric | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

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
        if (mounted) setError('The practice rubric could not load.')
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
      setError('The preview could not be verified. Reload the rubric and try again.')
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
      setNotice('Rubric saved on this PC.')
    } catch (err) {
      setValidated(null)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'The rubric changed in another session. Reload it before saving.'
          : 'The rubric could not be saved. Your edits are still here.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="text-xl font-semibold">Practice rubric</h2>
      <p className="mt-1 text-sm text-muted">
        These weights guide self-review and any AI practice score, not official UPSC marking. No AI
        provider is needed.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm">
          {error}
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
          Reload rubric
        </Button>
      )}
      {!rubric && !error && (
        <p role="status" className="mt-3 text-sm">
          Loading practice rubric…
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
            Late submission deduction (%)
            <input
              aria-label="Late submission deduction (%)"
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
          <p className="text-sm text-muted">
            Optional percentage-point deduction for new timed attempts submitted after their
            deadline. Existing attempts keep their original rubric.
          </p>
          {validated && (
            <p role="status">
              Validated preview · Late deduction: {validated.late_penalty_pct} percentage points.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted">
              Total: {total}/100 · Revision {rubric.revision}
            </p>
            <Button onClick={() => void preview()} disabled={!valid || busy}>
              Preview rubric
            </Button>
            <Button
              type="submit"
              variant="secondary"
              disabled={!valid || busy || !validated || !proposalMatches(validated)}
            >
              Save rubric
            </Button>
          </div>
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
        </form>
      )}
    </Card>
  )
}
