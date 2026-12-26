import { useLocale } from '../i18n/locale-context'
import { MAINS_TIMED_MESSAGES, type MainsTimedMessageKey } from '../i18n/screens/mains-timed'
import { screenText } from '../i18n/screens/types'
import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { NonGsTimedPanel } from './non-gs-timed-panel'
import { fitsEssayTemplate } from './paper-format-rules'

const PAPERS = [
  { id: 'qualifying-hindi', title: 'formatQualHindi' },
  { id: 'qualifying-english', title: 'formatQualEnglish' },
  { id: 'sociology-i', title: 'formatSociologyI' },
  { id: 'sociology-ii', title: 'formatSociologyII' },
  { id: 'essay', title: 'formatEssay' }
] as const
type Paper = (typeof PAPERS)[number]['id']
type Entry = { key: number; group: string; section: string; parts: string; selected: boolean }
type Group = {
  group_id: string
  section: string | null
  selected: boolean
  parts: { part_id: string; marks: number }[]
}
export type Manifest = {
  paper: Paper
  year: number
  source_locator: string
  owner_reviewed: true
  has_within_group_alternatives: false
  groups: Group[]
}
type Preview = {
  paper: Paper
  year: number
  source_locator: string
  groups: Group[]
  available_marks: number
  selected_marks: number
  selected_groups: number
  nominal_duration_minutes: 180
  preview_only: true
}
const field = 'mt-1 w-full rounded border border-line bg-surface p-2 text-sm'
const blank = (key: number): Entry => ({ key, group: '', section: '', parts: '', selected: false })

function parse(entry: Entry): Group | null {
  if (!/^Q[1-9][0-9]?$/.test(entry.group) || entry.section.trim().length > 40) return null
  const rows = entry.parts
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (!rows.length || rows.length > 30) return null
  const parts: Group['parts'] = []
  for (const row of rows) {
    const match = /^([^,]+),\s*([1-9][0-9]{0,2})$/.exec(row)
    if (!match) return null
    const id = match[1].trim()
    const marks = Number(match[2])
    if (!id || Array.from(id).length > 32 || marks > 300) return null
    parts.push({ part_id: id, marks })
  }
  return {
    group_id: entry.group,
    section: entry.section.trim() || null,
    selected: entry.selected,
    parts
  }
}
const total = (groups: Group[]): number =>
  groups.reduce((sum, group) => sum + group.parts.reduce((n, part) => n + part.marks, 0), 0)

function validPreview(result: Preview, input: Manifest): boolean {
  const selected = input.groups.filter((group) => group.selected)
  return (
    !!result &&
    result.preview_only === true &&
    result.nominal_duration_minutes === 180 &&
    result.paper === input.paper &&
    result.year === input.year &&
    result.source_locator === input.source_locator &&
    result.available_marks === total(input.groups) &&
    result.selected_marks === total(selected) &&
    result.selected_marks === (input.paper.startsWith('qualifying') ? 300 : 250) &&
    (input.paper !== 'essay' || fitsEssayTemplate(input.groups)) &&
    result.selected_groups === selected.length &&
    Array.isArray(result.groups) &&
    result.groups.length === input.groups.length &&
    result.groups.every((g, i) => {
      const expected = input.groups[i]
      return (
        g.group_id === expected.group_id &&
        g.section === expected.section &&
        g.selected === expected.selected &&
        Array.isArray(g.parts) &&
        g.parts.length === expected.parts.length &&
        g.parts.every(
          (p, j) => p.part_id === expected.parts[j].part_id && p.marks === expected.parts[j].marks
        )
      )
    })
  )
}

export function PaperFormatPanel(): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsTimedMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_TIMED_MESSAGES, locale, key, vars)
  const [open, setOpen] = useState(false)
  const [paper, setPaper] = useState<Paper>('qualifying-hindi')
  const [year, setYear] = useState('2025')
  const [source, setSource] = useState('')
  const [groups, setGroups] = useState<Entry[]>([blank(1)])
  const [alternatives, setAlternatives] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Preview | null>(null)
  const [error, setError] = useState<{ key: MainsTimedMessageKey } | { text: string } | null>(null)
  const errorText = error === null ? '' : 'text' in error ? error.text : m(error.key)
  const sequence = useRef(0)
  const nextKey = useRef(2)
  const lock = useRef(false)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  const sociology = paper.startsWith('sociology')
  const essay = paper === 'essay'
  const parsed = groups.map(parse)
  const validGroups = parsed.filter((g): g is Group => g !== null)
  const valid =
    validGroups.length === groups.length &&
    validGroups.reduce((sum, g) => sum + g.parts.length, 0) <= 128 &&
    (!essay || fitsEssayTemplate(validGroups)) &&
    /^20(1[6-9]|2[0-6])$/.test(year) &&
    !!source.trim() &&
    Array.from(source.trim()).length <= 300
  const clear = (): void => {
    setResult(null)
    setError(null)
    setConfirmed(false)
  }
  const change = (key: number, patch: Partial<Omit<Entry, 'key'>>): void => {
    setGroups((entries) =>
      entries.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry))
    )
    clear()
  }
  async function preview(): Promise<void> {
    if (!valid || !confirmed || alternatives || lock.current) return
    const body: Manifest = {
      paper,
      year: Number(year),
      source_locator: source.trim(),
      owner_reviewed: true,
      has_within_group_alternatives: false,
      groups: validGroups
    }
    lock.current = true
    const ticket = ++sequence.current
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const response = await api<Preview>('POST', '/mains/paper-format/preview', body)
      if (ticket !== sequence.current) return
      if (!validPreview(response, body)) throw Error('invalid manifest receipt')
      setResult(response)
    } catch (failure) {
      if (ticket !== sequence.current) return
      const detail =
        failure instanceof ApiError && failure.status === 422
          ? (failure.body as { detail?: unknown } | null)?.detail
          : null
      setError(typeof detail === 'string' ? { text: detail } : { key: 'formatError' })
    } finally {
      lock.current = false
      if (ticket === sequence.current) setBusy(false)
    }
  }
  const validatedManifest: Manifest | null = result
    ? {
        paper: result.paper,
        year: result.year,
        source_locator: result.source_locator,
        owner_reviewed: true,
        has_within_group_alternatives: false,
        groups: result.groups
      }
    : null
  return (
    <Card role="region" aria-label={m('formatHeading')} className="space-y-3">
      <Button
        type="button"
        variant="ghost"
        className="w-full justify-between px-0 text-left"
        disabled={busy}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          clear()
        }}
      >
        {m('formatHeading')} <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">{m('formatIntro')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">
              {m('formatPaper')}
              <select
                aria-label={m('formatPaper')}
                className={field}
                value={paper}
                disabled={busy}
                onChange={(event) => {
                  const chosen = PAPERS.find((p) => p.id === event.target.value)
                  if (chosen) {
                    setPaper(chosen.id)
                    clear()
                  }
                }}
              >
                {PAPERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {m(p.title)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              {m('formatYear')}
              <input
                aria-label={m('formatYear')}
                className={field}
                value={year}
                type="number"
                min={2016}
                max={2026}
                disabled={busy}
                onChange={(event) => {
                  setYear(event.target.value)
                  clear()
                }}
              />
            </label>
          </div>
          <label className="block text-sm">
            {m('formatSource')}
            <input
              aria-label={m('formatSource')}
              className={field}
              maxLength={300}
              value={source}
              disabled={busy}
              onChange={(event) => {
                setSource(event.target.value)
                clear()
              }}
              placeholder={m('formatSourceExample')}
            />
          </label>
          <p className="text-xs text-muted">{m('formatLabelNote')}</p>
          <p className="text-sm">
            {sociology
              ? m('formatSociologyRule')
              : essay
                ? m('formatEssayRule')
                : m('formatQualifyingRule')}
          </p>
          <p className="text-xs text-muted">
            {essay ? m('formatEssayExample') : m('formatPartExample')}
          </p>
          <div className="space-y-2">
            {groups.map((entry, i) => (
              <fieldset className="rounded border border-line p-2 space-y-2" key={entry.key}>
                <legend className="font-medium text-sm">
                  {m('formatEntered', { number: i + 1 })}
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="text-sm">
                    {m('formatGroupID', { number: i + 1 })}
                    <input
                      aria-label={m('formatGroupID', { number: i + 1 })}
                      className={field}
                      placeholder="Q1"
                      maxLength={3}
                      value={entry.group}
                      disabled={busy}
                      onChange={(e) => change(entry.key, { group: e.target.value })}
                    />
                  </label>
                  <label className="text-sm">
                    {m('formatSection', { number: i + 1 })}
                    <input
                      aria-label={m('formatSection', { number: i + 1 })}
                      className={field}
                      placeholder={sociology || essay ? m('formatAB') : m('formatBlank')}
                      maxLength={40}
                      value={entry.section}
                      disabled={busy}
                      onChange={(e) => change(entry.key, { section: e.target.value })}
                    />
                  </label>
                </div>
                <label className="block text-sm">
                  {m('formatPartIDs', { number: i + 1 })}
                  <textarea
                    aria-label={m('formatPartIDs', { number: i + 1 })}
                    className={field}
                    rows={3}
                    maxLength={1200}
                    value={entry.parts}
                    disabled={busy}
                    onChange={(e) => change(entry.key, { parts: e.target.value })}
                  />
                </label>
                <div className="flex flex-wrap gap-2 items-center">
                  <label className="flex gap-2 text-sm items-center">
                    <input
                      type="checkbox"
                      checked={entry.selected}
                      disabled={busy}
                      onChange={(e) => change(entry.key, { selected: e.target.checked })}
                    />
                    {m('formatSelect', { number: i + 1 })}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || groups.length === 1}
                    onClick={() => {
                      setGroups((g) => g.filter((item) => item.key !== entry.key))
                      clear()
                    }}
                  >
                    {m('formatRemove', { number: i + 1 })}
                  </Button>
                </div>
              </fieldset>
            ))}
          </div>
          <Button
            type="button"
            disabled={busy || groups.length >= 30}
            onClick={() => {
              const key = nextKey.current++
              setGroups((g) => [...g, blank(key)])
              clear()
            }}
          >
            {m('formatAdd')}
          </Button>
          <p className="text-sm">
            {m('formatEntryCount', {
              valid: validGroups.length,
              total: groups.length,
              marks: total(validGroups.filter((g) => g.selected))
            })}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={alternatives}
              disabled={busy}
              onChange={(e) => {
                setAlternatives(e.target.checked)
                clear()
              }}
            />
            {m('formatAlternatives')}
          </label>
          {alternatives && <p role="alert">{m('formatAlternativesWarning')}</p>}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || alternatives}
              onChange={(e) => {
                setConfirmed(e.target.checked)
                setResult(null)
                setError(null)
              }}
            />
            {m('formatConsent')}
          </label>
          <Button
            variant="primary"
            type="button"
            disabled={!valid || !confirmed || alternatives || busy}
            onClick={() => void preview()}
          >
            {m('formatValidate')}
          </Button>
          {busy && <p role="status">{m('formatChecking')}</p>}
          {errorText && <p role="alert">{errorText}</p>}
          {result && (
            <section
              className="rounded border border-line p-3 space-y-2"
              aria-label={m('formatValidatedAria')}
            >
              <h3 className="font-medium">{m('formatValidated')}</h3>
              <p>
                {m('formatResultCount', {
                  groups: result.selected_groups,
                  marks: result.selected_marks,
                  available: result.available_marks
                })}
              </p>
              <p>{m('formatDuration', { minutes: result.nominal_duration_minutes })}</p>
              <ul className="text-sm">
                {result.groups.map((g) => (
                  <li key={g.group_id}>
                    {g.group_id}
                    {g.section ? ` · ${g.section}` : ''} · {m('formatMarks', { marks: total([g]) })}{' '}
                    · {g.selected ? m('formatSelected') : m('formatNotSelected')}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">{m('formatConstraints')}</p>
            </section>
          )}
        </>
      )}
      <NonGsTimedPanel manifest={validatedManifest} />
    </Card>
  )
}
