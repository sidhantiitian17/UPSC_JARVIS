import { useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Stakeholder = { name: string; interest: string }
type Option = { action: string; benefits: string; harms: string }
type Case = {
  prompt: string
  stakeholders: Stakeholder[]
  dilemma: string
  options: Option[]
  decision: string
  tradeoffs: string
}
type Review = Record<
  'stakeholders' | 'dilemma' | 'alternatives' | 'tradeoffs' | 'decision',
  boolean | null
>
type Draft = { record_id: string; revision: number; case: Case; review: Review }
const path = '/mains/ethics-case'
const field = 'mt-1 w-full rounded-lg border border-line bg-surface-2 p-2 text-sm'
const emptyStakeholder = (): Stakeholder => ({ name: '', interest: '' })
const emptyOption = (): Option => ({ action: '', benefits: '', harms: '' })
const emptyCase = (): Case => ({
  prompt: '',
  stakeholders: [emptyStakeholder()],
  dilemma: '',
  options: [emptyOption(), emptyOption()],
  decision: '',
  tradeoffs: ''
})
const emptyReview = (): Review => ({
  stakeholders: null,
  dilemma: null,
  alternatives: null,
  tradeoffs: null,
  decision: null
})
const checks: { key: keyof Review; label: string }[] = [
  { key: 'stakeholders', label: 'Did I identify affected groups and their interests?' },
  { key: 'dilemma', label: 'Did I explain the competing ethical duties or values?' },
  { key: 'alternatives', label: 'Did I compare feasible, distinct actions?' },
  { key: 'tradeoffs', label: 'Did I consider benefits, harms and unintended consequences?' },
  { key: 'decision', label: 'Did I justify my decision and explain safeguards?' }
]

function TextField({
  label,
  value,
  max,
  change
}: {
  label: string
  value: string
  max: number
  change: (value: string) => void
}): React.JSX.Element {
  return (
    <label className="block text-sm">
      {label}
      <textarea
        aria-label={label}
        className={field}
        rows={3}
        maxLength={max}
        value={value}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  )
}

export function EthicsCasePanel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState<Draft | null>(null)
  const [worksheet, setWorksheet] = useState<Case>(emptyCase)
  const [review, setReview] = useState<Review>(emptyReview)
  const [permission, setPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState(false)
  const [status, setStatus] = useState('')
  const [rubric, setRubric] = useState<{
    criteria: { criterion: string; status: string; guidance: string }[]
    met_range: string
    next_step: string
  } | null>(null)
  const [error, setError] = useState('')
  const running = useRef(false)
  const dirty =
    JSON.stringify(worksheet) !== JSON.stringify(saved?.case ?? emptyCase()) ||
    JSON.stringify(review) !== JSON.stringify(saved?.review ?? emptyReview())

  const install = (draft: Draft | null): void => {
    setSaved(draft)
    setWorksheet(draft?.case ?? emptyCase())
    setReview(draft?.review ?? emptyReview())
    setPermission(false)
    setRemove(false)
  }
  const run = async (fn: () => Promise<void>): Promise<void> => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await fn()
    } catch {
      setError('The local ethics case could not be verified. Your unsaved text stays here.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const load = (): void => {
    void run(async () => {
      const value = await api<{ draft: Draft | null }>('GET', path)
      install(value.draft)
      setLoaded(true)
    })
  }
  const changeCase = (value: Case): void => {
    setWorksheet(value)
    setReview(emptyReview())
    setPermission(false)
    setRemove(false)
    setStatus('')
    setRubric(null)
  }
  const valid =
    worksheet.prompt.trim() &&
    worksheet.stakeholders.every((item) => item.name.trim()) &&
    worksheet.options.every((item) => item.action.trim()) &&
    new Set(worksheet.stakeholders.map((item) => item.name.trim().toLowerCase())).size ===
      worksheet.stakeholders.length &&
    new Set(worksheet.options.map((item) => item.action.trim().toLowerCase())).size ===
      worksheet.options.length

  return (
    <Card>
      <section aria-label="GS4 ethics case workshop" className="min-w-0 space-y-3">
        <h2 className="text-xl font-semibold">GS4 ethics case workshop</h2>
        <p className="text-sm text-muted">
          Structure your own or privately authorized scenario. Reason through stakeholders,
          dilemmas, alternatives, consequences and a decision. Self-checks are your own review, not
          examiner marks, verified facts or AI grading.
        </p>
        {!open ? (
          <Button
            onClick={() => {
              setOpen(true)
              load()
            }}
          >
            Open ethics case
          </Button>
        ) : (
          <>
            {!loaded && (
              <Button disabled={busy} onClick={load}>
                Reload ethics case
              </Button>
            )}
            {loaded && (
              <fieldset disabled={busy} className="min-w-0 space-y-3">
                <TextField
                  label="Private case scenario"
                  value={worksheet.prompt}
                  max={2000}
                  change={(prompt) => changeCase({ ...worksheet, prompt })}
                />
                <h3 className="font-semibold">Stakeholder map</h3>
                {worksheet.stakeholders.map((item, index) => (
                  <div key={index} className="space-y-2 rounded border border-line p-3">
                    <TextField
                      label={`Stakeholder ${index + 1}`}
                      value={item.name}
                      max={120}
                      change={(name) =>
                        changeCase({
                          ...worksheet,
                          stakeholders: worksheet.stakeholders.map((s, i) =>
                            i === index ? { ...s, name } : s
                          )
                        })
                      }
                    />
                    <TextField
                      label={`Interest or concern ${index + 1}`}
                      value={item.interest}
                      max={600}
                      change={(interest) =>
                        changeCase({
                          ...worksheet,
                          stakeholders: worksheet.stakeholders.map((s, i) =>
                            i === index ? { ...s, interest } : s
                          )
                        })
                      }
                    />
                    <Button
                      variant="ghost"
                      disabled={worksheet.stakeholders.length <= 1}
                      onClick={() =>
                        changeCase({
                          ...worksheet,
                          stakeholders: worksheet.stakeholders.filter((_, i) => i !== index)
                        })
                      }
                    >
                      Remove stakeholder {index + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  disabled={worksheet.stakeholders.length >= 8}
                  onClick={() =>
                    changeCase({
                      ...worksheet,
                      stakeholders: [...worksheet.stakeholders, emptyStakeholder()]
                    })
                  }
                >
                  Add stakeholder
                </Button>
                <TextField
                  label="Ethical dilemma"
                  value={worksheet.dilemma}
                  max={1200}
                  change={(dilemma) => changeCase({ ...worksheet, dilemma })}
                />
                <h3 className="font-semibold">Compare alternative actions</h3>
                {worksheet.options.map((item, index) => (
                  <div key={index} className="space-y-2 rounded border border-line p-3">
                    {(['action', 'benefits', 'harms'] as const).map((key) => (
                      <TextField
                        key={key}
                        label={`Option ${index + 1} ${key}`}
                        value={item[key]}
                        max={600}
                        change={(value) =>
                          changeCase({
                            ...worksheet,
                            options: worksheet.options.map((o, i) =>
                              i === index ? { ...o, [key]: value } : o
                            )
                          })
                        }
                      />
                    ))}
                    <Button
                      variant="ghost"
                      disabled={worksheet.options.length <= 2}
                      onClick={() =>
                        changeCase({
                          ...worksheet,
                          options: worksheet.options.filter((_, i) => i !== index)
                        })
                      }
                    >
                      Remove option {index + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  disabled={worksheet.options.length >= 6}
                  onClick={() =>
                    changeCase({ ...worksheet, options: [...worksheet.options, emptyOption()] })
                  }
                >
                  Add option
                </Button>
                <TextField
                  label="Trade-offs and safeguards"
                  value={worksheet.tradeoffs}
                  max={1200}
                  change={(tradeoffs) => changeCase({ ...worksheet, tradeoffs })}
                />
                <TextField
                  label="Reasoned decision"
                  value={worksheet.decision}
                  max={1200}
                  change={(decision) => changeCase({ ...worksheet, decision })}
                />
                <h3 className="font-semibold">Private self-check rubric</h3>
                <p className="text-sm text-muted">
                  Choose each answer yourself. Editing the case clears these checks so you can
                  review the changed reasoning.
                </p>
                {checks.map(({ key, label }) => (
                  <label key={key} className="block text-sm">
                    {label}
                    <select
                      aria-label={label}
                      className={field}
                      value={String(review[key])}
                      onChange={(event) => {
                        const value = event.target.value
                        setReview({ ...review, [key]: value === 'null' ? null : value === 'true' })
                        setPermission(false)
                        setRemove(false)
                      }}
                    >
                      <option value="null">Not reviewed</option>
                      <option value="true">Yes, by my own review</option>
                      <option value="false">Needs work</option>
                    </select>
                  </label>
                ))}
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={permission}
                    onChange={(event) => setPermission(event.target.checked)}
                  />
                  I confirm saving this exact case and my self-checks. This is my own or privately
                  authorized material.
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={!valid || !dirty || !permission}
                    onClick={() =>
                      void run(async () => {
                        const draft = await api<Draft>('PUT', path, {
                          record_id: saved?.record_id ?? null,
                          revision: saved?.revision ?? null,
                          case: worksheet,
                          review,
                          confirm: true,
                          private_use: true
                        })
                        install(draft)
                        setStatus('Private ethics case saved.')
                      })
                    }
                  >
                    Save private ethics case
                  </Button>
                  <Button
                    disabled={!valid}
                    onClick={() =>
                      void run(async () => {
                        setRubric(await api('POST', `${path}/rubric`, { case: worksheet, review }))
                      })
                    }
                  >
                    Check decision rubric
                  </Button>
                  <Button disabled={!dirty} onClick={() => install(saved)}>
                    Discard unsaved case edits
                  </Button>
                  <Button disabled={dirty} onClick={load}>
                    Reload saved case
                  </Button>
                  {saved && (
                    <Button variant="danger" disabled={dirty} onClick={() => setRemove(true)}>
                      Delete saved case
                    </Button>
                  )}
                </div>
                {rubric && (
                  <section aria-label="Decision rubric" className="space-y-1 text-sm">
                    <h3 className="font-semibold">
                      Practice decision rubric (not an official marking scheme): {rubric.met_range}
                    </h3>
                    <ul className="list-disc space-y-1 pl-5">
                      {rubric.criteria.map((row) => (
                        <li key={row.criterion}>
                          <strong>{row.criterion}</strong>: {row.status} — {row.guidance}
                        </li>
                      ))}
                    </ul>
                    <p>Next step: {rubric.next_step}</p>
                  </section>
                )}
                {remove && saved && (
                  <div className="flex flex-wrap gap-2">
                    <p className="text-sm">Delete this private case and self-checks?</p>
                    <Button
                      variant="danger"
                      onClick={() =>
                        void run(async () => {
                          await api('DELETE', path, {
                            record_id: saved.record_id,
                            revision: saved.revision,
                            confirm: true
                          })
                          install(null)
                          setStatus('Private case deleted.')
                        })
                      }
                    >
                      Confirm delete ethics case
                    </Button>
                    <Button onClick={() => setRemove(false)}>Cancel deletion</Button>
                  </div>
                )}
              </fieldset>
            )}
            <Button
              disabled={busy || dirty}
              onClick={() => {
                setOpen(false)
                setLoaded(false)
              }}
            >
              Close ethics case
            </Button>
          </>
        )}
        {busy && (
          <p role="status" className="text-sm">
            Checking local case…
          </p>
        )}
        {status && (
          <p role="status" className="text-sm">
            {status}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm">
            {error}
          </p>
        )}
      </section>
    </Card>
  )
}
