import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { formatClock } from '../timer/timer-machine'
import {
  clearPaperEditor,
  keepPaperEditor,
  readPaperEditor,
  type PendingPaperEditor
} from './full-paper-draft-cache'

const PATH = '/mains/papers'
type Bank = components['schemas']['MainsQuestionOut']
type Summary = {
  id: string
  revision: number
  status: 'timed' | 'expired' | 'recovered' | 'finished'
  started_ms: number
  deadline_ms: number
  finished_ms: number | null
  finish_kind: 'timed' | 'expired' | 'recovered' | null
}
type Slot = {
  slot_index: number
  question_id: number
  question_revision: number
  topic: string
  prompt: string
  marks: 10 | 15
  provenance: 'manual-authored' | 'manual-supplied'
  attribution: string
  snapshot_hash: string
  answer: string
  skipped: boolean
}
type Paper = Summary & {
  remaining_ms: number | null
  blocked_reason: 'question-changed' | null
  slots: Slot[]
  total_marks: 250
  duration_minutes: 180
  score: null
}
const safeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
function validSummary(value: Summary): boolean {
  return (
    !!value &&
    typeof value.id === 'string' &&
    /^[a-f0-9]{32}$/.test(value.id) &&
    safeInt(value.revision) &&
    safeInt(value.started_ms) &&
    value.deadline_ms === value.started_ms + 10800000 &&
    ['timed', 'expired', 'recovered', 'finished'].includes(value.status) &&
    (value.status === 'finished'
      ? safeInt(value.finished_ms) &&
        ['timed', 'expired', 'recovered'].includes(value.finish_kind ?? '')
      : value.finished_ms === null && value.finish_kind === null)
  )
}
function validPaper(value: Paper): boolean {
  return (
    validSummary(value) &&
    value.total_marks === 250 &&
    value.duration_minutes === 180 &&
    value.score === null &&
    [null, 'question-changed'].includes(value.blocked_reason) &&
    (value.status === 'timed'
      ? safeInt(value.remaining_ms) && value.remaining_ms > 0 && value.remaining_ms <= 10800000
      : value.remaining_ms === (value.status === 'expired' ? 0 : null)) &&
    Array.isArray(value.slots) &&
    value.slots.length === 20 &&
    new Set(value.slots.map((slot) => slot?.question_id)).size === 20 &&
    value.slots.filter((slot) => slot?.marks === 10).length === 10 &&
    value.slots.filter((slot) => slot?.marks === 15).length === 10 &&
    value.slots.every(
      (slot, index) =>
        !!slot &&
        slot.slot_index === index &&
        safeInt(slot.question_id) &&
        slot.question_id > 0 &&
        safeInt(slot.question_revision) &&
        typeof slot.prompt === 'string' &&
        !!slot.prompt.trim() &&
        typeof slot.topic === 'string' &&
        typeof slot.attribution === 'string' &&
        ['manual-authored', 'manual-supplied'].includes(slot.provenance) &&
        typeof slot.snapshot_hash === 'string' &&
        /^[a-f0-9]{64}$/.test(slot.snapshot_hash) &&
        typeof slot.answer === 'string' &&
        slot.answer.length <= 16000 &&
        typeof slot.skipped === 'boolean'
    )
  )
}
function checked(value: Paper): Paper {
  if (!validPaper(value)) throw Error('Invalid paper receipt')
  return value
}

export function FullPaperPanel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [paper, setPaper] = useState<Paper | null>(null)
  const [history, setHistory] = useState<Summary[]>([])
  const [bank, setBank] = useState<Bank[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [picked, setPicked] = useState<Bank[]>([])
  const [slotIndex, setSlotIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [detached, setDetached] = useState<PendingPaperEditor | null>(null)
  const [discardEdit, setDiscardEdit] = useState(false)
  const [approval, setApproval] = useState<'start' | 'finish' | 'delete' | null>(null)
  const [received, setReceived] = useState(0)
  const [now, setNow] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current += 1
    },
    []
  )
  const slot = paper?.slots[slotIndex]
  const dirty = !!slot && answer !== slot.answer
  const countdown =
    paper?.status === 'timed' && paper.remaining_ms !== null
      ? Math.max(0, paper.remaining_ms - Math.max(0, now - received))
      : null
  const editable =
    paper?.status === 'timed' &&
    countdown !== null &&
    countdown > 0 &&
    !paper.blocked_reason &&
    !detached &&
    !busy
  useEffect(() => {
    if (!open || paper?.status !== 'timed' || countdown === null || countdown <= 0) return
    const timer = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(timer)
  }, [open, paper?.status, countdown])
  const show = (
    next: Paper,
    selected = 0,
    requestedAt = performance.now(),
    restoreUnsaved = false
  ): void => {
    const current = checked(next)
    const unsaved = restoreUnsaved ? readPaperEditor() : null
    if (
      !restoreUnsaved ||
      current.status === 'finished' ||
      (unsaved && unsaved.paperId !== current.id)
    )
      clearPaperEditor()
    const matchingPaper =
      unsaved && current.status !== 'finished' && unsaved.paperId === current.id ? unsaved : null
    if (matchingPaper) selected = matchingPaper.slotIndex
    const exact =
      matchingPaper &&
      matchingPaper.revision === current.revision &&
      current.slots[selected]?.answer === matchingPaper.savedAnswer
    setDetached(matchingPaper && !exact ? matchingPaper : null)
    // Subtract whole round trip from displayed estimate; server monotonic clock remains authoritative.
    setReceived(requestedAt)
    setNow(performance.now())
    setPaper(current)
    setSlotIndex(selected)
    setAnswer(exact && matchingPaper ? matchingPaper.text : current.slots[selected].answer)
    setApproval(null)
    setDiscardEdit(false)
  }
  const run = async (work: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++generation.current
    const alive = (): boolean => id === generation.current
    setBusy(true)
    setError('')
    setApproval(null)
    try {
      await work(alive)
    } catch (failure) {
      if (alive()) {
        const detail =
          failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
        setError(
          typeof detail === 'string'
            ? detail
            : 'Could not verify the full paper. Reload saved state before retrying; unsaved editor text is unchanged.'
        )
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const load = (): void => {
    void run(async (alive) => {
      const at = performance.now()
      const [current, list] = await Promise.all([
        api<Paper | null>('GET', `${PATH}/current`),
        api<Summary[]>('GET', PATH)
      ])
      if (!alive()) return
      if (!Array.isArray(list) || !list.every(validSummary)) throw Error('Invalid history')
      setHistory(list)
      setLoaded(true)
      if (current) show(current, 0, at, true)
      else {
        clearPaperEditor()
        setDetached(null)
        setPaper(null)
        setAnswer('')
      }
    })
  }
  const loadBank = (before?: number): void => {
    void run(async (alive) => {
      const page = await api<components['schemas']['MainsQuestionPage']>(
        'GET',
        `/mains/questions?limit=50${before === undefined ? '' : `&before_id=${before}`}`
      )
      if (!alive()) return
      if (!Array.isArray(page.items)) throw Error('Invalid bank page')
      setBank((previous) =>
        before === undefined
          ? page.items
          : [
              ...previous,
              ...page.items.filter((item) => !previous.some((prior) => prior.id === item.id))
            ]
      )
      setCursor(page.next_before_id)
    })
  }
  const ten = picked.filter((q) => q.marks === 10).length,
    fifteen = picked.filter((q) => q.marks === 15).length
  const begin = (): void => {
    if (approval !== 'start' || ten !== 10 || fifteen !== 10) return
    void run(async (alive) => {
      const at = performance.now()
      const result = await api<Paper>('POST', PATH, {
        questions: picked.map((q) => ({ question_id: q.id, question_revision: q.revision })),
        confirm: true
      })
      if (!alive()) return
      if (
        !validPaper(result) ||
        result.status !== 'timed' ||
        result.slots.some(
          (slot, i) =>
            slot.question_id !== picked[i].id ||
            slot.question_revision !== picked[i].revision ||
            slot.prompt !== picked[i].prompt ||
            slot.marks !== picked[i].marks
        )
      )
        throw Error('Wrong paper roster')
      show(result, 0, at)
      setPicked([])
      setBank([])
    })
  }
  const select = (index: number): void => {
    if (busy || dirty || detached || !paper) return
    setSlotIndex(index)
    setAnswer(paper.slots[index].answer)
    setApproval(null)
  }
  const save = (skipped: boolean): void => {
    if (!paper || !slot || !editable) return
    const expected = paper
    const edited = answer
    void run(async (alive) => {
      const at = performance.now()
      const result = await api<Paper>('PUT', `${PATH}/${expected.id}/slots/${slotIndex}`, {
        revision: expected.revision,
        answer: edited,
        skipped
      })
      if (!alive()) return
      if (
        !validPaper(result) ||
        result.id !== expected.id ||
        result.revision !== expected.revision + 1 ||
        result.slots[slotIndex].answer !== edited ||
        result.slots[slotIndex].skipped !== skipped
      )
        throw Error('Wrong draft receipt')
      show(result, slotIndex, at)
    })
  }
  const refresh = (): void => {
    if (!paper) return
    const id = paper.id
    void run(async (alive) => {
      const at = performance.now()
      const found = await api<Paper>('GET', `${PATH}/${id}`)
      if (alive()) {
        if (found.id !== id) throw Error('Wrong paper')
        show(found, slotIndex, at, true)
      }
    })
  }
  const finish = (): void => {
    if (
      !paper ||
      dirty ||
      detached ||
      approval !== 'finish' ||
      paper.status === 'finished' ||
      paper.blocked_reason
    )
      return
    const expected = paper
    void run(async (alive) => {
      const result = await api<Paper>('POST', `${PATH}/${expected.id}/finish`, {
        revision: expected.revision,
        confirm: true
      })
      if (!alive()) return
      if (
        !validPaper(result) ||
        result.id !== expected.id ||
        result.status !== 'finished' ||
        result.revision !== expected.revision + 1 ||
        result.slots.some(
          (item, i) =>
            item.answer !== expected.slots[i].answer || item.skipped !== expected.slots[i].skipped
        )
      )
        throw Error('Wrong finish receipt')
      show(result, slotIndex)
      setHistory((previous) => [result, ...previous.filter((item) => item.id !== result.id)])
    })
  }
  const remove = (): void => {
    if (!paper || dirty || detached || approval !== 'delete') return
    const expected = paper
    void run(async (alive) => {
      await api<null>('DELETE', `${PATH}/${expected.id}`, {
        revision: expected.revision,
        confirm: true
      })
      if (alive()) {
        clearPaperEditor()
        setDetached(null)
        setPaper(null)
        setHistory((previous) => previous.filter((item) => item.id !== expected.id))
        setAnswer('')
      }
    })
  }
  return (
    <Card role="region" aria-label="Full-length GS paper practice" className="space-y-3">
      <h2 className="text-xl font-semibold">Full-length GS paper practice</h2>
      <p className="text-sm text-muted">
        Your own exact 20 bank questions · 250 marks · one continuous 180-minute clock. Separate
        private paper artifact, not an official paper, score or automatic evaluation.
      </p>
      {!open ? (
        <Button
          type="button"
          onClick={() => {
            setOpen(true)
            load()
          }}
        >
          Open full-paper practice
        </Button>
      ) : (
        <>
          {busy && <p role="status">Reading or saving the local paper…</p>}
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          {!loaded && !busy && (
            <Button type="button" onClick={load}>
              Reload full-paper practice
            </Button>
          )}
          {loaded && !paper && (
            <section className="space-y-2">
              <h3 className="font-medium">Choose your own full paper</h3>
              <p className="text-sm">
                {ten}/10 ten-mark questions · {fifteen}/10 fifteen-mark questions selected. The
                order selected is the paper order.
              </p>
              {!bank.length && (
                <Button type="button" disabled={busy} onClick={() => loadBank()}>
                  Load saved bank questions
                </Button>
              )}
              {bank.length > 0 && (
                <div className="max-h-64 min-w-0 overflow-y-auto rounded border border-line p-2 space-y-2">
                  {bank.map((q) => {
                    const selected = picked.some((item) => item.id === q.id)
                    return (
                      <label key={q.id} className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={
                            busy || (!selected && (q.marks === 10 ? ten >= 10 : fifteen >= 10))
                          }
                          onChange={(event) => {
                            setPicked((previous) =>
                              event.target.checked
                                ? [...previous, q]
                                : previous.filter((item) => item.id !== q.id)
                            )
                            setApproval(null)
                          }}
                        />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {q.prompt} · {q.marks} marks · {q.topic}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
              {cursor !== null && (
                <Button type="button" disabled={busy} onClick={() => loadBank(cursor)}>
                  Load more saved bank questions
                </Button>
              )}
              {picked.length > 0 && (
                <details>
                  <summary className="text-sm">Selected questions in paper order</summary>
                  <ol className="list-decimal pl-6 text-sm [overflow-wrap:anywhere]">
                    {picked.map((q) => (
                      <li key={q.id}>
                        {q.prompt} ({q.marks} marks)
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {bank.length > 0 && (ten < 10 || fifteen < 10) && (
                <p className="text-xs text-muted">
                  If your bank lacks ten distinct questions of each mark format, add
                  owner-authorized questions in the question bank. No questions will be fabricated.
                </p>
              )}
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approval === 'start'}
                  disabled={busy || ten !== 10 || fifteen !== 10}
                  onChange={(event) => setApproval(event.target.checked ? 'start' : null)}
                />
                Start the continuous 180-minute paper clock now. Restart cannot recreate a timed
                clock.
              </label>
              <Button
                type="button"
                variant="primary"
                disabled={busy || approval !== 'start' || ten !== 10 || fifteen !== 10}
                onClick={begin}
              >
                Start full paper
              </Button>
              {history.filter((item) => item.status === 'finished').length > 0 && (
                <section>
                  <h3 className="font-medium">Saved full-paper history</h3>
                  {history
                    .filter((item) => item.status === 'finished')
                    .map((item) => (
                      <Button
                        key={item.id}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async (alive) => {
                            const found = await api<Paper>('GET', `${PATH}/${item.id}`)
                            if (alive()) {
                              if (found.id !== item.id || found.status !== 'finished')
                                throw Error('Wrong paper')
                              show(found)
                            }
                          })
                        }
                      >
                        Open paper {new Date(item.started_ms).toLocaleString()} ({item.finish_kind})
                      </Button>
                    ))}
                </section>
              )}
            </section>
          )}
          {paper && slot && (
            <section className="space-y-3">
              <p className="font-medium">
                {paper.status === 'finished'
                  ? `Finished paper · preserved ${paper.finish_kind} artifact`
                  : paper.status === 'recovered'
                    ? 'Recovered paper · no timed countdown can be reconstructed'
                    : paper.status === 'expired'
                      ? 'Paper time ended · retained drafts only'
                      : 'Full paper · one continuous clock'}
              </p>
              {paper.status === 'timed' && countdown !== null && (
                <p
                  role="timer"
                  aria-label="Full paper time remaining"
                  className="text-xl font-semibold tabular-nums"
                >
                  {formatClock(countdown)}
                </p>
              )}
              {paper.status === 'timed' && countdown === 0 && (
                <p role="status">
                  Displayed time ended. Server clock is authoritative; refresh to review status.
                  Unsaved text is not included in retained drafts.
                </p>
              )}
              {paper.blocked_reason && (
                <p role="alert">
                  A frozen bank question changed or was deleted. Saved paper drafts remain, but
                  writing and finishing are blocked. Discard only if you choose to delete the paper.
                </p>
              )}
              <p className="text-xs text-muted">
                Countdown is a local display estimate of the server clock. A forward device-clock
                adjustment can end the paper early; a rollback cannot restore lost time. No
                per-question timers or automatic submission. Save each answer before switching
                questions.
              </p>
              <div
                role="group"
                className="paper-question-navigator grid min-w-0 gap-1"
                aria-label="Paper question navigator"
              >
                {paper.slots.map((item) => (
                  <Button
                    key={item.slot_index}
                    className="min-w-0 px-2 whitespace-normal [overflow-wrap:anywhere]"
                    aria-current={item.slot_index === slotIndex ? true : undefined}
                    type="button"
                    variant={item.slot_index === slotIndex ? 'primary' : 'secondary'}
                    disabled={busy || dirty || !!detached}
                    onClick={() => select(item.slot_index)}
                    aria-label={`Question ${item.slot_index + 1}, ${item.marks} marks${item.skipped ? ', revisit' : ''}${item.answer.trim() ? ', draft saved' : ''}`}
                  >
                    {item.slot_index + 1}
                    {item.skipped ? ' *' : ''}
                  </Button>
                ))}
              </div>
              <p className="text-sm [overflow-wrap:anywhere]">
                Question {slotIndex + 1} · {slot.marks} marks · {slot.topic}
                {slot.skipped ? ' · Marked for revisit' : ''}
              </p>
              <p className="whitespace-pre-wrap break-words font-medium">{slot.prompt}</p>
              <p className="text-xs text-muted [overflow-wrap:anywhere]">
                {slot.provenance}
                {slot.attribution ? ` · ${slot.attribution}` : ''}
              </p>
              <label className="block text-sm">
                Paper answer draft
                <textarea
                  aria-label="Paper answer draft"
                  className="mt-1 w-full rounded border border-line bg-app-bg p-2"
                  rows={8}
                  maxLength={16000}
                  value={answer}
                  readOnly={!editable}
                  onChange={(event) => {
                    const text = event.target.value
                    setAnswer(text)
                    keepPaperEditor({
                      paperId: paper.id,
                      revision: paper.revision,
                      slotIndex,
                      savedAnswer: slot.answer,
                      text
                    })
                    setApproval(null)
                    setDiscardEdit(false)
                  }}
                />
              </label>
              {detached && (
                <section
                  className="rounded border border-line p-2 space-y-2"
                  aria-label="Recovered unsaved text from older paper revision"
                >
                  <p className="text-sm">
                    The saved paper changed. This unsaved text is kept separately for you to copy,
                    but cannot overwrite a newer saved draft. Discard it explicitly before editing
                    or finishing.
                  </p>
                  <textarea
                    className="w-full rounded border border-line p-2 text-sm"
                    aria-label="Older unsaved paper text"
                    readOnly
                    value={detached.text}
                  />
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      clearPaperEditor()
                      setDetached(null)
                    }}
                  >
                    Discard older unsaved text
                  </Button>
                </section>
              )}
              <p className="text-xs text-muted">
                Unsaved editor text is kept only in this app session across navigation. It is not in
                backups and is lost on app close, privacy changes or explicit discard.
              </p>
              <p className="text-xs text-muted">
                {dirty
                  ? 'Unsaved editor text. Save before switching, or explicitly discard local changes.'
                  : 'Saved answer state.'}
              </p>
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={!dirty && !slot.skipped}
                    onClick={() => save(false)}
                  >
                    Save answer draft
                  </Button>
                  <Button type="button" onClick={() => save(true)}>
                    Save and mark for revisit
                  </Button>
                </div>
              )}
              {dirty &&
                (discardEdit ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        clearPaperEditor()
                        setAnswer(slot.answer)
                        setDiscardEdit(false)
                        setApproval(null)
                      }}
                    >
                      Confirm discard unsaved editor text
                    </Button>
                    <Button type="button" onClick={() => setDiscardEdit(false)}>
                      Keep editing
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDiscardEdit(true)}
                  >
                    Discard unsaved editor changes
                  </Button>
                ))}
              <Button type="button" disabled={busy} onClick={refresh}>
                Refresh saved paper and clock
              </Button>
              <div className="space-y-2 border-t border-line pt-3">
                {paper.status !== 'finished' && !paper.blocked_reason && (
                  <>
                    <label className="flex gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={approval === 'finish'}
                        disabled={busy || dirty || !!detached}
                        onChange={(event) => setApproval(event.target.checked ? 'finish' : null)}
                      />
                      Finish this paper using only its retained saved answers, including blank or
                      skipped slots. No score will be calculated.
                    </label>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy || dirty || !!detached || approval !== 'finish'}
                      onClick={finish}
                    >
                      Finish full paper
                    </Button>
                  </>
                )}
                {paper.status === 'finished' && (
                  <Button
                    type="button"
                    disabled={busy || dirty || !!detached}
                    onClick={() => {
                      setPaper(null)
                      setAnswer('')
                      setApproval(null)
                    }}
                  >
                    New paper selection
                  </Button>
                )}
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={approval === 'delete'}
                    disabled={busy || dirty || !!detached}
                    onChange={(event) => setApproval(event.target.checked ? 'delete' : null)}
                  />
                  Delete this private paper artifact and its retained draft answers. Bank questions
                  stay.
                </label>
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy || dirty || !!detached || approval !== 'delete'}
                  onClick={remove}
                >
                  Delete full paper
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </Card>
  )
}
