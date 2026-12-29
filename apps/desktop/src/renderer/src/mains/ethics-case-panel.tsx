import { useLocale } from '../i18n/locale-context'
import {
  MAINS_WORKSHOP_MESSAGES,
  type MainsWorkshopMessageKey
} from '../i18n/screens/mains-workshop'
import { screenText } from '../i18n/screens/types'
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
const checks: { key: keyof Review; label: MainsWorkshopMessageKey }[] = [
  { key: 'stakeholders', label: 'ethicsReviewStakeholders' },
  { key: 'dilemma', label: 'ethicsReviewDilemma' },
  { key: 'alternatives', label: 'ethicsReviewAlt' },
  { key: 'tradeoffs', label: 'ethicsReviewTradeoffs' },
  { key: 'decision', label: 'ethicsReviewDecision' }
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
  const { locale } = useLocale()
  const m = (key: MainsWorkshopMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_WORKSHOP_MESSAGES, locale, key, vars)
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState<Draft | null>(null)
  const [worksheet, setWorksheet] = useState<Case>(emptyCase)
  const [review, setReview] = useState<Review>(emptyReview)
  const [permission, setPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState(false)
  const [status, setStatus] = useState<MainsWorkshopMessageKey | ''>('')
  const [rubric, setRubric] = useState<{
    criteria: { criterion: string; status: string; guidance: string }[]
    met_range: string
    next_step: string
  } | null>(null)
  const [error, setError] = useState<MainsWorkshopMessageKey | ''>('')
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
      setError('ethicsError')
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
      <section aria-label={m('ethicsHeading')} className="min-w-0 space-y-3">
        <h2 className="text-xl font-semibold">{m('ethicsHeading')}</h2>
        <p className="text-sm text-muted">{m('ethicsIntro')}</p>
        {!open ? (
          <Button
            onClick={() => {
              setOpen(true)
              load()
            }}
          >
            {m('ethicsOpen')}
          </Button>
        ) : (
          <>
            {!loaded && (
              <Button disabled={busy} onClick={load}>
                {m('ethicsReload')}
              </Button>
            )}
            {loaded && (
              <fieldset disabled={busy} className="min-w-0 space-y-3">
                <TextField
                  label={m('ethicsScenario')}
                  value={worksheet.prompt}
                  max={2000}
                  change={(prompt) => changeCase({ ...worksheet, prompt })}
                />
                <h3 className="font-semibold">{m('ethicsStakeholderHeading')}</h3>
                {worksheet.stakeholders.map((item, index) => (
                  <div key={index} className="space-y-2 rounded border border-line p-3">
                    <TextField
                      label={m('ethicsStakeholder', { number: index + 1 })}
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
                      label={m('ethicsInterest', { number: index + 1 })}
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
                      {m('ethicsRemoveStakeholder', { number: index + 1 })}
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
                  {m('ethicsAddStakeholder')}
                </Button>
                <TextField
                  label={m('ethicsDilemma')}
                  value={worksheet.dilemma}
                  max={1200}
                  change={(dilemma) => changeCase({ ...worksheet, dilemma })}
                />
                <h3 className="font-semibold">{m('ethicsOptionsHeading')}</h3>
                {worksheet.options.map((item, index) => (
                  <div key={index} className="space-y-2 rounded border border-line p-3">
                    {(['action', 'benefits', 'harms'] as const).map((key) => (
                      <TextField
                        key={key}
                        label={m('ethicsOption', {
                          number: index + 1,
                          field: m(
                            key === 'action'
                              ? 'ethicsAction'
                              : key === 'benefits'
                                ? 'ethicsBenefits'
                                : 'ethicsHarms'
                          )
                        })}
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
                      {m('ethicsRemoveOption', { number: index + 1 })}
                    </Button>
                  </div>
                ))}
                <Button
                  disabled={worksheet.options.length >= 6}
                  onClick={() =>
                    changeCase({ ...worksheet, options: [...worksheet.options, emptyOption()] })
                  }
                >
                  {m('ethicsAddOption')}
                </Button>
                <TextField
                  label={m('ethicsTradeoffs')}
                  value={worksheet.tradeoffs}
                  max={1200}
                  change={(tradeoffs) => changeCase({ ...worksheet, tradeoffs })}
                />
                <TextField
                  label={m('ethicsDecision')}
                  value={worksheet.decision}
                  max={1200}
                  change={(decision) => changeCase({ ...worksheet, decision })}
                />
                <h3 className="font-semibold">{m('ethicsSelfCheck')}</h3>
                <p className="text-sm text-muted">{m('ethicsSelfNote')}</p>
                {checks.map(({ key, label }) => (
                  <label key={key} className="block text-sm">
                    {m(label)}
                    <select
                      aria-label={m(label)}
                      className={field}
                      value={String(review[key])}
                      onChange={(event) => {
                        const value = event.target.value
                        setReview({ ...review, [key]: value === 'null' ? null : value === 'true' })
                        setPermission(false)
                        setRemove(false)
                      }}
                    >
                      <option value="null">{m('ethicsNotReviewed')}</option>
                      <option value="true">{m('ethicsYes')}</option>
                      <option value="false">{m('ethicsWork')}</option>
                    </select>
                  </label>
                ))}
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={permission}
                    onChange={(event) => setPermission(event.target.checked)}
                  />
                  {m('ethicsConsent')}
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
                        setStatus('ethicsSaved')
                      })
                    }
                  >
                    {m('ethicsSave')}
                  </Button>
                  <Button
                    disabled={!valid}
                    onClick={() =>
                      void run(async () => {
                        setRubric(await api('POST', `${path}/rubric`, { case: worksheet, review }))
                      })
                    }
                  >
                    {m('ethicsCheck')}
                  </Button>
                  <Button disabled={!dirty} onClick={() => install(saved)}>
                    {m('ethicsDiscard')}
                  </Button>
                  <Button disabled={dirty} onClick={load}>
                    {m('ethicsReloadSaved')}
                  </Button>
                  {saved && (
                    <Button variant="danger" disabled={dirty} onClick={() => setRemove(true)}>
                      {m('ethicsDelete')}
                    </Button>
                  )}
                </div>
                {rubric && (
                  <section aria-label={m('ethicsRubricRegion')} className="space-y-1 text-sm">
                    <h3 className="font-semibold">
                      {m('ethicsRubricHeading', { range: rubric.met_range })}
                    </h3>
                    <ul className="list-disc space-y-1 pl-5">
                      {rubric.criteria.map((row) => (
                        <li key={row.criterion}>
                          <strong>{row.criterion}</strong>: {row.status} — {row.guidance}
                        </li>
                      ))}
                    </ul>
                    <p>{m('ethicsNext', { step: rubric.next_step })}</p>
                  </section>
                )}
                {remove && saved && (
                  <div className="flex flex-wrap gap-2">
                    <p className="text-sm">{m('ethicsDeleteQuestion')}</p>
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
                          setStatus('ethicsDeleted')
                        })
                      }
                    >
                      {m('ethicsConfirmDelete')}
                    </Button>
                    <Button onClick={() => setRemove(false)}>{m('ethicsCancelDelete')}</Button>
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
              {m('ethicsClose')}
            </Button>
          </>
        )}
        {busy && (
          <p role="status" className="text-sm">
            {m('ethicsChecking')}
          </p>
        )}
        {status && (
          <p role="status" className="text-sm">
            {m(status)}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm">
            {m(error)}
          </p>
        )}
      </section>
    </Card>
  )
}
