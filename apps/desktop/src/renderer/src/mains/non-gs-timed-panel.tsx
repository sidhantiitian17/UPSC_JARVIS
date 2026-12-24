import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { formatClock } from '../timer/timer-machine'
import type { Manifest } from './paper-format-panel'
import { fitsEssayTemplate } from './paper-format-rules'
import {
  clearNonGsEditor,
  keepNonGsEditor,
  readNonGsEditor,
  type PendingNonGsEditor
} from './non-gs-paper-draft-cache'

const PATH = '/mains/non-gs-papers'
const DURATION = 10_800_000
const field = 'mt-1 w-full min-w-0 rounded border border-line bg-surface p-2 text-sm'
const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const safe = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const types = ['qualifying-hindi', 'qualifying-english', 'sociology-i', 'sociology-ii', 'essay']
type Prompt = { group_id: string; part_id: string; prompt: string; media_locator: string | null }
type StartBody = { manifest: Manifest; prompts: Prompt[]; media_available: true }
type PreviewSlot = Prompt & { slot_index: number; marks: number; snapshot_hash: string }
type Slot = PreviewSlot & { answer: string; skipped: boolean }
type Preview = {
  manifest: Manifest
  preview_digest: string
  slots: PreviewSlot[]
  preview_only: true
}
type Summary = {
  id: string
  revision: number
  status: 'timed' | 'expired' | 'recovered' | 'finished'
  started_ms: number
  deadline_ms: number
  finished_ms: number | null
  finish_kind: 'timed' | 'expired' | 'recovered' | null
  paper: Manifest['paper']
  year: number
  preview_digest: string
}
type Paper = Summary & {
  manifest: Manifest
  remaining_ms: number | null
  slots: Slot[]
  score: null
  duration_minutes: 180
}

const text = (value: unknown, max: number, nonempty = true): value is string =>
  typeof value === 'string' && Array.from(value).length <= max && (!nonempty || !!value.trim())
function selected(manifest: Manifest): { group_id: string; part_id: string; marks: number }[] {
  return manifest.groups
    .filter((group) => group.selected)
    .flatMap((group) =>
      group.parts.map((part) => ({
        group_id: group.group_id,
        part_id: part.part_id,
        marks: part.marks
      }))
    )
}
function validManifest(m: Manifest): boolean {
  if (
    !m ||
    !types.includes(m.paper) ||
    !safe(m.year) ||
    m.year < 2016 ||
    m.year > 2026 ||
    !text(m.source_locator, 300) ||
    m.owner_reviewed !== true ||
    m.has_within_group_alternatives !== false ||
    !Array.isArray(m.groups) ||
    m.groups.length < 1 ||
    m.groups.length > 30 ||
    !m.groups.every(
      (g) =>
        g &&
        typeof g.group_id === 'string' &&
        /^Q[1-9][0-9]?$/.test(g.group_id) &&
        (g.section === null || text(g.section, 40)) &&
        typeof g.selected === 'boolean' &&
        Array.isArray(g.parts) &&
        g.parts.length >= 1 &&
        g.parts.length <= 30 &&
        g.parts.every(
          (p) => p && text(p.part_id, 32) && safe(p.marks) && p.marks >= 1 && p.marks <= 300
        )
    )
  )
    return false
  if (
    new Set(m.groups.map((g) => g.group_id)).size !== m.groups.length ||
    m.groups.reduce((n, g) => n + g.parts.length, 0) > 128 ||
    !m.groups.every(
      (g) =>
        new Set(g.parts.map((p) => p.part_id.normalize('NFC').toLowerCase())).size ===
        g.parts.length
    )
  )
    return false
  const groupTotals = m.groups.map((g) => g.parts.reduce((n, p) => n + p.marks, 0))
  const chosen = m.groups.filter((g) => g.selected)
  const chosenMarks = selected(m).reduce((n, p) => n + p.marks, 0)
  if (m.paper === 'essay') return fitsEssayTemplate(m.groups)
  if (!m.paper.startsWith('sociology'))
    return chosen.length === m.groups.length && chosenMarks === 300
  const ids = new Set(m.groups.map((g) => g.group_id))
  return (
    ids.size === 8 &&
    Array.from({ length: 8 }, (_, i) => 'Q' + (i + 1)).every((id) => ids.has(id)) &&
    m.groups.every((g) => g.section === (Number(g.group_id.slice(1)) <= 4 ? 'A' : 'B')) &&
    groupTotals.every((n) => n === 50) &&
    chosen.length === 5 &&
    chosenMarks === 250 &&
    chosen.some((g) => g.group_id === 'Q1') &&
    chosen.some((g) => g.group_id === 'Q5') &&
    chosen.some((g) => g.section === 'A' && g.group_id !== 'Q1') &&
    chosen.some((g) => g.section === 'B' && g.group_id !== 'Q5')
  )
}
function sameManifest(a: Manifest, b: Manifest): boolean {
  return (
    validManifest(a) &&
    validManifest(b) &&
    a.paper === b.paper &&
    a.year === b.year &&
    a.source_locator === b.source_locator &&
    a.groups.length === b.groups.length &&
    a.groups.every(
      (g, i) =>
        g.group_id === b.groups[i].group_id &&
        g.section === b.groups[i].section &&
        g.selected === b.groups[i].selected &&
        g.parts.length === b.groups[i].parts.length &&
        g.parts.every(
          (p, j) =>
            p.part_id === b.groups[i].parts[j].part_id && p.marks === b.groups[i].parts[j].marks
        )
    )
  )
}
function validRoster(slots: PreviewSlot[], manifest: Manifest): boolean {
  const roster = selected(manifest)
  return (
    Array.isArray(slots) &&
    slots.length === roster.length &&
    slots.length >= 1 &&
    slots.length <= 128 &&
    slots.every(
      (slot, i) =>
        slot &&
        slot.slot_index === i &&
        slot.group_id === roster[i].group_id &&
        slot.part_id === roster[i].part_id &&
        slot.marks === roster[i].marks &&
        text(slot.prompt, 4000) &&
        (slot.media_locator === null || text(slot.media_locator, 300)) &&
        digest(slot.snapshot_hash)
    )
  )
}
function sameSlot(a: PreviewSlot, b: PreviewSlot): boolean {
  return (
    a.slot_index === b.slot_index &&
    a.group_id === b.group_id &&
    a.part_id === b.part_id &&
    a.marks === b.marks &&
    a.prompt === b.prompt &&
    a.media_locator === b.media_locator &&
    a.snapshot_hash === b.snapshot_hash
  )
}
function validPreview(result: Preview, body: StartBody): boolean {
  return (
    !!result &&
    result.preview_only === true &&
    digest(result.preview_digest) &&
    sameManifest(result.manifest, body.manifest) &&
    validRoster(result.slots, body.manifest) &&
    result.slots.every(
      (s, i) =>
        s.group_id === body.prompts[i].group_id &&
        s.part_id === body.prompts[i].part_id &&
        s.prompt === body.prompts[i].prompt &&
        s.media_locator === body.prompts[i].media_locator
    )
  )
}
function validSummary(s: Summary): boolean {
  return (
    !!s &&
    typeof s.id === 'string' &&
    /^[0-9a-f]{32}$/.test(s.id) &&
    safe(s.revision) &&
    safe(s.started_ms) &&
    safe(s.deadline_ms) &&
    s.deadline_ms === s.started_ms + DURATION &&
    types.includes(s.paper) &&
    safe(s.year) &&
    s.year >= 2016 &&
    s.year <= 2026 &&
    digest(s.preview_digest) &&
    ['timed', 'expired', 'recovered', 'finished'].includes(s.status) &&
    (s.status === 'finished'
      ? safe(s.finished_ms) && ['timed', 'expired', 'recovered'].includes(s.finish_kind ?? '')
      : s.finished_ms === null && s.finish_kind === null)
  )
}
function validPaper(p: Paper): boolean {
  return (
    validSummary(p) &&
    validManifest(p.manifest) &&
    p.paper === p.manifest.paper &&
    p.year === p.manifest.year &&
    p.score === null &&
    p.duration_minutes === 180 &&
    validRoster(p.slots, p.manifest) &&
    (p.status === 'timed'
      ? safe(p.remaining_ms) && p.remaining_ms > 0 && p.remaining_ms <= DURATION
      : p.remaining_ms === (p.status === 'expired' ? 0 : null)) &&
    p.slots.every((s) => text(s.answer, 16000, false) && typeof s.skipped === 'boolean')
  )
}
function samePaper(a: Paper, b: Paper): boolean {
  return (
    a.id === b.id &&
    a.preview_digest === b.preview_digest &&
    a.started_ms === b.started_ms &&
    a.deadline_ms === b.deadline_ms &&
    sameManifest(a.manifest, b.manifest) &&
    a.slots.length === b.slots.length &&
    a.slots.every((s, i) => sameSlot(s, b.slots[i]))
  )
}
function label(slot: { group_id: string; part_id: string }): string {
  return slot.group_id + ' ' + slot.part_id
}

type SetupProps = {
  manifest: Manifest
  busy: boolean
  previewing: (body: StartBody) => Promise<Preview>
  starting: (body: StartBody, receipt: Preview) => void
}
function Setup({ manifest, busy, previewing, starting }: SetupProps): React.JSX.Element {
  const roster = selected(manifest)
  const [prompts, setPrompts] = useState(() =>
    roster.map((s) => ({
      group_id: s.group_id,
      part_id: s.part_id,
      prompt: '',
      media_locator: null as string | null
    }))
  )
  const [available, setAvailable] = useState(false)
  const [receipt, setReceipt] = useState<Preview | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [cursor, setCursor] = useState(0)
  const current = prompts[cursor]
  const clear = (): void => {
    setReceipt(null)
    setConfirm(false)
  }
  function update(patch: Partial<Prompt>): void {
    setPrompts((prior) => prior.map((p, i) => (i === cursor ? { ...p, ...patch } : p)))
    clear()
    setAvailable(false)
  }
  const valid = prompts.every(
    (p) =>
      text(p.prompt.trim(), 4000) && (p.media_locator === null || text(p.media_locator.trim(), 300))
  )
  const body: StartBody = {
    manifest,
    prompts: prompts.map((p) => ({
      ...p,
      prompt: p.prompt.trim(),
      media_locator: p.media_locator?.trim() || null
    })),
    media_available: true
  }
  return (
    <section className="space-y-3 min-w-0" aria-label="Selected private non-GS prompts">
      <h3 className="font-semibold">Enter your selected private prompts</h3>
      <p className="text-sm text-muted">
        Only selected parts from the validated owner manifest are needed. Enter your own or
        authorized text. A media label is an opaque reminder to use your own copy outside the app,
        never a file path, URL fetch or attachment.
      </p>
      <p className="text-sm">
        {prompts.filter((p) => p.prompt.trim()).length}/{prompts.length} prompts entered ·{' '}
        {roster.reduce((n, s) => n + s.marks, 0)} marks
      </p>
      <label className="block text-sm">
        Selected part to prepare
        <select
          aria-label="Selected part to prepare"
          className={field}
          value={cursor}
          disabled={busy}
          onChange={(e) => setCursor(Number(e.target.value))}
        >
          {roster.map((s, i) => (
            <option key={i} value={i}>
              {label(s)} · {s.marks} marks{prompts[i].prompt.trim() ? ' · entered' : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Prompt {label(current)}
        <textarea
          aria-label={'Prompt ' + label(current)}
          className={field}
          rows={5}
          maxLength={4000}
          disabled={busy}
          value={current.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
        />
      </label>
      <label className="block text-sm">
        Optional media label {label(current)}
        <input
          aria-label={'Optional media label ' + label(current)}
          className={field}
          maxLength={300}
          disabled={busy}
          value={current.media_locator ?? ''}
          onChange={(e) => update({ media_locator: e.target.value || null })}
          placeholder="e.g. My printed diagram"
        />
      </label>
      <label className="flex gap-2 text-sm">
        <input
          type="checkbox"
          checked={available}
          disabled={busy}
          onChange={(e) => {
            setAvailable(e.target.checked)
            clear()
          }}
        />
        I have the private edition and all required media available to me; I may use this material
        privately.
      </label>
      <Button
        disabled={busy || !valid || !available}
        onClick={() => {
          clear()
          void previewing(body)
            .then(setReceipt)
            .catch(() => {})
        }}
      >
        Preview exact non-GS paper
      </Button>
      {receipt && (
        <section className="rounded border border-line p-3 space-y-2 min-w-0">
          <h4 className="font-semibold">Review the exact selected paper</h4>
          <p className="text-sm">
            No timer has started. Preview digest:{' '}
            <code className="break-all">{receipt.preview_digest}</code>
          </p>
          <ol className="max-h-72 overflow-y-auto space-y-2 text-sm">
            {receipt.slots.map((s) => (
              <li key={s.slot_index} className="border-t border-line pt-2 [overflow-wrap:anywhere]">
                {label(s)} · {s.marks} marks<p className="whitespace-pre-wrap">{s.prompt}</p>
                {s.media_locator && <p>Owner media label: {s.media_locator}</p>}
              </li>
            ))}
          </ol>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirm}
              disabled={busy}
              onChange={(e) => setConfirm(e.target.checked)}
            />
            Start the continuous 180-minute paper clock now using this exact private preview; I
            confirm private use.
          </label>
          <Button
            variant="primary"
            disabled={!confirm || busy}
            onClick={() => {
              if (confirm && validPreview(receipt, body)) starting(body, receipt)
            }}
          >
            Start non-GS paper
          </Button>
        </section>
      )}
    </section>
  )
}

export function NonGsTimedPanel({ manifest }: { manifest: Manifest | null }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [paper, setPaper] = useState<Paper | null>(null)
  const [history, setHistory] = useState<Summary[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [detached, setDetached] = useState<PendingNonGsEditor | null>(null)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [approval, setApproval] = useState<'finish' | 'delete' | null>(null)
  const [discard, setDiscard] = useState(false)
  const [received, setReceived] = useState(0)
  const [now, setNow] = useState(0)
  const lock = useRef(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current += 1
    },
    []
  )
  const slot = paper?.slots[index]
  const dirty = !!slot && answer !== slot.answer
  const remaining =
    paper?.status === 'timed' && paper.remaining_ms !== null
      ? Math.max(0, paper.remaining_ms - Math.max(0, now - received))
      : null
  const editable =
    paper?.status === 'timed' &&
    remaining !== null &&
    remaining > 0 &&
    !busy &&
    !uncertain &&
    !detached
  useEffect(() => {
    if (!open || paper?.status !== 'timed' || remaining === null || remaining === 0) return
    const timer = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(timer)
  }, [open, paper?.status, remaining])
  async function run<T>(fn: (alive: () => boolean) => Promise<T>): Promise<T> {
    if (lock.current) throw Error('busy')
    lock.current = true
    const id = ++generation.current
    const alive = (): boolean => generation.current === id
    setBusy(true)
    setError('')
    setApproval(null)
    try {
      return await fn(alive)
    } catch (failure) {
      if (alive()) {
        setUncertain(true)
        const detail =
          failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
        setError(
          typeof detail === 'string'
            ? detail
            : 'Could not verify the local non-GS paper. Refresh saved state; unsaved editor text is unchanged.'
        )
      }
      throw failure
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  function show(found: Paper, preferred: number, at: number, restore: boolean): void {
    if (!validPaper(found)) throw Error('Bad paper receipt')
    const pending = restore ? readNonGsEditor() : null
    const matching = pending && pending.paperId === found.id
    const chosen =
      matching && found.slots[pending.slotIndex]
        ? pending.slotIndex
        : Math.min(preferred, found.slots.length - 1)
    const exact =
      matching &&
      found.status === 'timed' &&
      pending.revision === found.revision &&
      chosen === pending.slotIndex &&
      found.slots[chosen].answer === pending.savedAnswer
    if (!restore) clearNonGsEditor()
    setDetached(pending && !exact ? pending : null)
    setPaper(found)
    setIndex(chosen)
    setAnswer(exact && pending ? pending.text : found.slots[chosen].answer)
    setReceived(at)
    setNow(performance.now())
    setUncertain(false)
    setDiscard(false)
    setApproval(null)
  }
  async function loadCurrent(alive: () => boolean, missingId?: string): Promise<void> {
    const at = performance.now()
    const [current, list] = await Promise.all([
      api<Paper | null>('GET', PATH + '/current'),
      api<Summary[]>('GET', PATH)
    ])
    if (!alive()) return
    if (
      !Array.isArray(list) ||
      !list.every(validSummary) ||
      current?.status === 'finished' ||
      (missingId !== undefined &&
        (current?.id === missingId || list.some((item) => item.id === missingId)))
    )
      throw Error('Invalid history')
    if (current) show(current, 0, at, true)
    else {
      setPaper(null)
      setAnswer('')
      setDetached(readNonGsEditor())
      setUncertain(false)
      setDiscard(false)
    }
    setHistory(list)
    setLoaded(true)
  }
  function load(): void {
    void run((alive) => loadCurrent(alive)).catch(() => {})
  }
  function previewing(body: StartBody): Promise<Preview> {
    return run(async (alive) => {
      const result = await api<Preview>('POST', PATH + '/preview', body)
      if (!alive() || !validPreview(result, body)) throw Error('Invalid preview')
      setUncertain(false)
      return result
    })
  }
  function starting(body: StartBody, receipt: Preview): void {
    if (paper || detached || !validPreview(receipt, body)) return
    void run(async (alive) => {
      const at = performance.now()
      const next = await api<Paper>('POST', PATH, {
        ...body,
        preview_digest: receipt.preview_digest,
        confirm: true,
        private_use: true
      })
      if (!alive()) return
      if (
        !validPaper(next) ||
        next.status !== 'timed' ||
        next.preview_digest !== receipt.preview_digest ||
        !sameManifest(next.manifest, receipt.manifest) ||
        !next.slots.every((s, i) => sameSlot(s, receipt.slots[i]) && s.answer === '' && !s.skipped)
      )
        throw Error('Wrong start receipt')
      show(next, 0, at, false)
    }).catch(() => {})
  }
  function refresh(): void {
    if (!paper) {
      load()
      return
    }
    const expected = paper
    void run(async (alive) => {
      const at = performance.now()
      let next: Paper
      try {
        next = await api<Paper>('GET', PATH + '/' + expected.id)
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404) {
          if (alive()) await loadCurrent(alive, expected.id)
          return
        }
        throw failure
      }
      if (!alive()) return
      if (!validPaper(next) || !samePaper(expected, next) || next.revision < expected.revision)
        throw Error('Wrong refreshed paper')
      show(next, index, at, true)
    }).catch(() => {})
  }
  function save(skipped: boolean): void {
    if (!editable || !paper || !slot) return
    const expected = paper
    const entered = answer
    void run(async (alive) => {
      const at = performance.now()
      const next = await api<Paper>('PUT', PATH + '/' + expected.id + '/slots/' + index, {
        revision: expected.revision,
        answer: entered,
        skipped
      })
      if (!alive()) return
      if (
        !validPaper(next) ||
        !samePaper(expected, next) ||
        next.revision !== expected.revision + 1 ||
        next.slots.some((s, i) =>
          i === index
            ? s.answer !== entered || s.skipped !== skipped
            : s.answer !== expected.slots[i].answer || s.skipped !== expected.slots[i].skipped
        )
      )
        throw Error('Wrong save receipt')
      show(next, index, at, false)
    }).catch(() => {})
  }
  function finish(): void {
    if (
      !paper ||
      paper.status === 'finished' ||
      dirty ||
      detached ||
      uncertain ||
      approval !== 'finish'
    )
      return
    const expected = paper
    void run(async (alive) => {
      const next = await api<Paper>('POST', PATH + '/' + expected.id + '/finish', {
        revision: expected.revision,
        confirm: true
      })
      if (!alive()) return
      if (
        !validPaper(next) ||
        !samePaper(expected, next) ||
        next.status !== 'finished' ||
        next.revision !== expected.revision + 1 ||
        next.slots.some(
          (s, i) => s.answer !== expected.slots[i].answer || s.skipped !== expected.slots[i].skipped
        )
      )
        throw Error('Wrong finish receipt')
      show(next, index, performance.now(), false)
      setHistory((prior) => [next, ...prior.filter((s) => s.id !== next.id)])
    }).catch(() => {})
  }
  function remove(): void {
    if (!paper || dirty || detached || uncertain || approval !== 'delete') return
    const expected = paper
    void run(async (alive) => {
      await api('DELETE', PATH + '/' + expected.id, { revision: expected.revision, confirm: true })
      if (!alive()) return
      clearNonGsEditor()
      setPaper(null)
      setAnswer('')
      setHistory((prior) => prior.filter((s) => s.id !== expected.id))
      setUncertain(false)
    }).catch(() => {})
  }
  return (
    <section
      className="border-t border-line pt-3 space-y-3 min-w-0"
      aria-label="Non-GS timed practice"
    >
      <h2 className="font-semibold">Non-GS timed practice</h2>
      <p className="text-sm text-muted">
        Practice your own qualifying Hindi/English, Sociology I/II or supported two-section Essay
        paper. No official content supplied. One server-authoritative three-hour clock. No score is
        calculated.
      </p>
      {!open ? (
        <Button
          onClick={() => {
            setOpen(true)
            load()
          }}
        >
          Open non-GS timed practice
        </Button>
      ) : (
        <>
          {busy && <p role="status">Checking local paper…</p>}
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          {(!loaded || uncertain) && (
            <Button disabled={busy} onClick={refresh}>
              Reload non-GS saved state
            </Button>
          )}
          {detached && (
            <section className="rounded border border-line p-3 space-y-2">
              <p className="text-sm">
                This unsaved text belongs to a different, changed or no longer timed paper. It
                cannot overwrite retained answers; copy it privately or discard it explicitly.
              </p>
              <textarea
                className={field}
                aria-label="Older unsaved non-GS text"
                value={detached.text}
                readOnly
              />
              <Button
                disabled={busy}
                onClick={() => {
                  clearNonGsEditor()
                  setDetached(null)
                }}
              >
                Discard older unsaved non-GS text
              </Button>
            </section>
          )}
          {loaded && !paper && !detached && (
            <>
              {manifest && validManifest(manifest) ? (
                <Setup
                  key={JSON.stringify(manifest)}
                  manifest={manifest}
                  busy={busy || uncertain}
                  previewing={previewing}
                  starting={starting}
                />
              ) : (
                <p className="text-sm">
                  To create a paper, first validate your own format in the workshop above. Saved
                  papers can be reopened without entering a new manifest.
                </p>
              )}
              {history
                .filter((h) => h.status === 'finished')
                .map((h) => (
                  <Button
                    key={h.id}
                    disabled={busy}
                    onClick={() =>
                      void run(async (alive) => {
                        const found = await api<Paper>('GET', PATH + '/' + h.id)
                        if (!alive()) return
                        if (!validPaper(found) || found.id !== h.id || found.status !== 'finished')
                          throw Error('Wrong history receipt')
                        show(found, 0, performance.now(), true)
                      }).catch(() => {})
                    }
                  >
                    Open saved {h.paper} {h.year} ({new Date(h.started_ms).toLocaleString()})
                  </Button>
                ))}
            </>
          )}
          {paper && slot && (
            <section className="space-y-3 min-w-0">
              <p className="font-medium">
                {paper.paper} · {paper.year} ·{' '}
                {paper.status === 'timed'
                  ? 'Continuous paper clock'
                  : paper.status === 'recovered'
                    ? 'Recovered — no timed editing'
                    : paper.status === 'expired'
                      ? 'Expired — retained drafts only'
                      : `Finished — ${paper.finish_kind} artifact`}
              </p>
              {paper.status === 'timed' && remaining !== null && !uncertain && (
                <p
                  role="timer"
                  aria-label="Non-GS paper time remaining"
                  className="text-xl font-semibold tabular-nums"
                >
                  {formatClock(remaining)}
                </p>
              )}
              {uncertain && (
                <p className="text-sm">
                  Saved clock and revision are uncertain. Refresh before editing or finishing.
                </p>
              )}
              {remaining === 0 && (
                <p className="text-sm">
                  Displayed time ended. Refresh the server clock. Unsaved text is not a retained
                  answer.
                </p>
              )}
              <p className="text-xs text-muted">
                Time is a conservative local display estimate only. Restart cannot reconstruct a
                timed session. No automatic submission. Save before switching parts.
              </p>
              <label className="block text-sm">
                Current answer part
                <select
                  className={field}
                  aria-label="Current answer part"
                  disabled={busy || dirty || !!detached}
                  value={index}
                  onChange={(e) => {
                    const i = Number(e.target.value)
                    setIndex(i)
                    setAnswer(paper.slots[i].answer)
                    setApproval(null)
                  }}
                >
                  {paper.slots.map((s) => (
                    <option value={s.slot_index} key={s.slot_index}>
                      {label(s)} · {s.marks} marks{s.skipped ? ' · revisit' : ''}
                      {s.answer ? ' · saved' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-sm">
                {label(slot)} · {slot.marks} marks
              </p>
              <p className="whitespace-pre-wrap break-words font-medium">{slot.prompt}</p>
              {slot.media_locator && (
                <p className="text-xs text-muted break-words">
                  Owner media label: {slot.media_locator} (not opened or verified)
                </p>
              )}
              <label className="block text-sm">
                Non-GS answer draft
                <textarea
                  aria-label="Non-GS answer draft"
                  className={field}
                  rows={8}
                  maxLength={16000}
                  value={answer}
                  readOnly={!editable}
                  onChange={(e) => {
                    if (!editable) return
                    const value = e.target.value
                    setAnswer(value)
                    keepNonGsEditor({
                      paperId: paper.id,
                      revision: paper.revision,
                      slotIndex: index,
                      savedAnswer: slot.answer,
                      text: value
                    })
                    setApproval(null)
                    setDiscard(false)
                  }}
                />
              </label>
              <p className="text-xs text-muted">
                {dirty ? 'Unsaved answer text.' : 'Retained saved answer.'} Unsaved text remains
                only in this app session across navigation, not in backups or after close/privacy
                actions.
              </p>
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={!dirty && !slot.skipped} onClick={() => save(false)}>
                    Save non-GS answer draft
                  </Button>
                  <Button onClick={() => save(true)}>Save and mark non-GS part for revisit</Button>
                </div>
              )}
              {dirty &&
                (discard ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        clearNonGsEditor()
                        setAnswer(slot.answer)
                        setDiscard(false)
                      }}
                    >
                      Confirm discard unsaved non-GS answer
                    </Button>
                    <Button onClick={() => setDiscard(false)}>Keep unsaved text</Button>
                  </div>
                ) : (
                  <Button disabled={busy} onClick={() => setDiscard(true)}>
                    Discard unsaved non-GS answer
                  </Button>
                ))}
              <Button disabled={busy} onClick={refresh}>
                Refresh non-GS paper and clock
              </Button>
              {paper.status !== 'finished' && (
                <>
                  <label className="flex gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={approval === 'finish'}
                      disabled={busy || dirty || !!detached || uncertain}
                      onChange={(e) => setApproval(e.target.checked ? 'finish' : null)}
                    />
                    Finish with retained answers only; blank or skipped parts remain, no score.
                  </label>
                  <Button
                    variant="primary"
                    disabled={busy || dirty || !!detached || uncertain || approval !== 'finish'}
                    onClick={finish}
                  >
                    Finish non-GS paper
                  </Button>
                </>
              )}
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approval === 'delete'}
                  disabled={busy || dirty || !!detached || uncertain}
                  onChange={(e) => setApproval(e.target.checked ? 'delete' : null)}
                />
                Delete this private paper and its retained answers.
              </label>
              <Button
                variant="danger"
                disabled={busy || dirty || !!detached || uncertain || approval !== 'delete'}
                onClick={remove}
              >
                Delete non-GS paper
              </Button>
              {paper.status === 'finished' && (
                <Button disabled={busy || dirty || !!detached} onClick={load}>
                  Back to paper selection
                </Button>
              )}
            </section>
          )}
        </>
      )}
    </section>
  )
}
