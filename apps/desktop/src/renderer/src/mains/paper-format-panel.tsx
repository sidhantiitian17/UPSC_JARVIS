import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { NonGsTimedPanel } from './non-gs-timed-panel'
import { fitsEssayTemplate } from './paper-format-rules'

const PAPERS = [
  { id: 'qualifying-hindi', title: 'Qualifying Hindi' },
  { id: 'qualifying-english', title: 'Qualifying English' },
  { id: 'sociology-i', title: 'Sociology Paper I' },
  { id: 'sociology-ii', title: 'Sociology Paper II' },
  { id: 'essay', title: 'Essay (supported two-section format)' }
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
  const [open, setOpen] = useState(false)
  const [paper, setPaper] = useState<Paper>('qualifying-hindi')
  const [year, setYear] = useState('2025')
  const [source, setSource] = useState('')
  const [groups, setGroups] = useState<Entry[]>([blank(1)])
  const [alternatives, setAlternatives] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Preview | null>(null)
  const [error, setError] = useState('')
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
    setError('')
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
    setError('')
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
      setError(
        typeof detail === 'string'
          ? detail
          : 'Could not validate this manifest. Check your entered labels, parts, marks and selection.'
      )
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
    <Card role="region" aria-label="Non-GS paper format preview" className="space-y-3">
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
        Non-GS paper format preview <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">
            Manually transcribe only the format of your authorized edition, not question text. This
            is a private, session-only structural manifest, not an official roster, timed paper or
            grade. Nothing is saved.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">
              Paper format
              <select
                aria-label="Paper format"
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
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Paper year (2016–2026)
              <input
                aria-label="Paper year (2016–2026)"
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
            Owner source locator label
            <input
              aria-label="Owner source locator label"
              className={field}
              maxLength={300}
              value={source}
              disabled={busy}
              onChange={(event) => {
                setSource(event.target.value)
                clear()
              }}
              placeholder="e.g. My 2025 paper, instruction page"
            />
          </label>
          <p className="text-xs text-muted">
            A label only: no file or URL is opened or verified. Review the actual edition yourself.
          </p>
          <p className="text-sm">
            {sociology
              ? 'Supported Sociology format: enter all eight groups Q1–Q8; A is Q1–Q4, B is Q5–Q8. Each group totals 50 marks. Select Q1 and Q5 plus three other groups with at least one other group from each section.'
              : essay
                ? 'Supported Essay template only: enter the actual candidate list from your reviewed edition, not a fixed count. Every candidate is one whole essay of 125 marks in section A or B. Select exactly one from each section (250 selected marks). If your edition differs, do not use this template.'
                : 'Supported qualifying format: enter every required group and every required part for the chosen edition. Select all groups; marks must total 300. No optional alternatives are supported.'}
          </p>
          <p className="text-xs text-muted">
            {essay
              ? 'For this Essay template enter whole, 125 for every candidate. Group IDs identify the actual candidate (Q plus its exact number); no question text or official roster is supplied.'
              : 'Enter each part on its own line as identifier, marks (for example a, 20). For a question with no subparts use whole, 50 (or the printed marks). Hindi part labels such as क are supported; group IDs use Q plus their exact number.'}
          </p>
          <div className="space-y-2">
            {groups.map((entry, i) => (
              <fieldset className="rounded border border-line p-2 space-y-2" key={entry.key}>
                <legend className="font-medium text-sm">Entered group {i + 1}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="text-sm">
                    Group ID {i + 1}
                    <input
                      aria-label={`Group ID ${i + 1}`}
                      className={field}
                      placeholder="Q1"
                      maxLength={3}
                      value={entry.group}
                      disabled={busy}
                      onChange={(e) => change(entry.key, { group: e.target.value })}
                    />
                  </label>
                  <label className="text-sm">
                    Section {i + 1}
                    <input
                      aria-label={`Section ${i + 1}`}
                      className={field}
                      placeholder={sociology || essay ? 'A or B' : 'Blank if none'}
                      maxLength={40}
                      value={entry.section}
                      disabled={busy}
                      onChange={(e) => change(entry.key, { section: e.target.value })}
                    />
                  </label>
                </div>
                <label className="block text-sm">
                  Part IDs and marks {i + 1}
                  <textarea
                    aria-label={`Part IDs and marks ${i + 1}`}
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
                    Select group {i + 1}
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
                    Remove group {i + 1}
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
            Add question group
          </Button>
          <p className="text-sm">
            Entered parseable groups: {validGroups.length}/{groups.length}; selected entered marks:{' '}
            {total(validGroups.filter((g) => g.selected))}. Not yet validated.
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
            My edition contains alternatives within a question group
          </label>
          {alternatives && (
            <p role="alert">
              This format cannot represent within-group alternatives. Do not enter an inaccurate
              simplified manifest.
            </p>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || alternatives}
              onChange={(e) => {
                setConfirmed(e.target.checked)
                setResult(null)
                setError('')
              }}
            />
            I reviewed this exact edition, checked its instructions match the supported format, and
            entered every required group/part, using only my authorized private material.
          </label>
          <Button
            variant="primary"
            type="button"
            disabled={!valid || !confirmed || alternatives || busy}
            onClick={() => void preview()}
          >
            Validate paper format preview
          </Button>
          {busy && <p role="status">Checking entered manifest…</p>}
          {error && <p role="alert">{error}</p>}
          {result && (
            <section
              className="rounded border border-line p-3 space-y-2"
              aria-label="Validated owner format"
            >
              <h3 className="font-medium">Owner manifest fits the supported format</h3>
              <p>
                {result.selected_groups} selected group(s) · {result.selected_marks} selected marks
                · {result.available_marks} entered available marks.
              </p>
              <p>
                Nominal duration label: {result.nominal_duration_minutes} minutes. No timer has
                started.
              </p>
              <ul className="text-sm">
                {result.groups.map((g) => (
                  <li key={g.group_id}>
                    {g.group_id}
                    {g.section ? ` · ${g.section}` : ''} · {total([g])} marks ·{' '}
                    {g.selected ? 'selected' : 'not selected'}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">
                Arithmetic and selection constraints only. No source authenticity, complete official
                roster, answer quality, grade or timed attempt is established.
              </p>
            </section>
          )}
        </>
      )}
      <NonGsTimedPanel manifest={validatedManifest} />
    </Card>
  )
}
