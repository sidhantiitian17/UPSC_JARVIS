import { useState } from 'react'
import { Button } from '../components/ui/button'

const LIMIT = 240

function ScratchSlot({
  label,
  help,
  check
}: {
  label: string
  help: string
  check: string
}): React.JSX.Element {
  const [text, setText] = useState('')
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-surface-2 p-3">
      <p className="text-sm text-muted">{help}</p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {label}
        <textarea
          rows={3}
          maxLength={LIMIT}
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value.slice(0, LIMIT))}
          className="w-full rounded border border-line bg-app-bg p-2 font-normal"
        />
      </label>
      <p className="text-xs text-muted">
        {words} {words === 1 ? 'word' : 'words'} · {text.length}/{LIMIT} characters
      </p>
      <p className="text-sm">Check yourself: {check}</p>
    </div>
  )
}

export function IntroConclusionDrill({
  questionId,
  revision,
  disabled
}: {
  questionId: number
  revision: number
  disabled: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <Button type="button" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>
        Try intro and conclusion drill
      </Button>
    )
  }
  return (
    <section
      aria-label="Private intro and conclusion drill"
      className="mt-3 flex flex-col gap-3 rounded-lg border border-line p-3"
    >
      <div>
        <h4 className="font-semibold">Two-line writing drill</h4>
        <p className="text-xs text-muted">
          Bank question {questionId} · revision {revision} · use the exact question above.
        </p>
        <p className="mt-2 text-sm text-muted">
          Temporary scratch work only; not saved to your answer or profile. Closing, filtering or refreshing the bank,
          leaving this view, or changing the question discards it. No timer, AI, grade or XP.
        </p>
      </div>
      <div className="grid gap-2 min-[780px]:grid-cols-2">
        <ScratchSlot
          label="Two-line introduction"
          help="Line 1: orient the reader directly to the issue. Line 2: state your central lens, position or scope."
          check="Does this opening address the actual prompt without unsupported claims?"
        />
        <ScratchSlot
          label="Two-line conclusion"
          help="Line 1: return to the question with a reasoned synthesis. Line 2: add a relevant qualification or practical implication if called for."
          check="Does this ending follow from your argument, rather than introduce a new claim or slogan?"
        />
      </div>
      <Button type="button" variant="ghost" className="self-start" onClick={() => setOpen(false)}>
        Close and discard drill
      </Button>
    </section>
  )
}
