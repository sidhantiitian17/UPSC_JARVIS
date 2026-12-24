import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import {
  correctionDiff,
  practiceSheet,
  MAX_PRACTICE_LINES,
  type CorrectionDiff
} from './ocr-correction-diff'

/** Parent keys this component to the selected PDF and corrected text revision. */
export function OcrCorrectionPractice({
  machine,
  corrected,
  disabled
}: {
  machine: string
  corrected: string
  disabled: boolean
}): React.JSX.Element {
  const [diff, setDiff] = useState<CorrectionDiff | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [sheet, setSheet] = useState<string | null>(null)
  const [copyStatus, setCopyStatus] = useState('')
  const copyRevision = useRef(0)
  useEffect(
    () => () => {
      copyRevision.current++
    },
    []
  )

  const invalidateSheet = (): void => {
    copyRevision.current++
    setSheet(null)
    setCopyStatus('')
  }
  const change = (id: number, checked: boolean): void => {
    invalidateSheet()
    setSelected((previous) =>
      checked ? [...previous, id] : previous.filter((value) => value !== id)
    )
  }
  const compare = (): void => {
    invalidateSheet()
    setSelected([])
    setConfirmed(false)
    setDiff(correctionDiff(machine, corrected))
  }
  const makeSheet = (): void => {
    if (!confirmed || disabled || !diff) return
    invalidateSheet()
    setSheet(practiceSheet(diff, selected))
  }
  const copy = async (): Promise<void> => {
    if (disabled || !confirmed || !sheet) return
    const exact = sheet
    const revision = ++copyRevision.current
    try {
      await navigator.clipboard.writeText(exact)
      if (copyRevision.current === revision)
        setCopyStatus('Copied selected practice sheet to the local clipboard.')
    } catch {
      if (copyRevision.current === revision)
        setCopyStatus('Clipboard unavailable. Select the practice sheet text and copy it manually.')
    }
  }
  return (
    <section
      aria-label="Correction practice worksheet"
      className="space-y-2 rounded-lg border border-line p-3"
    >
      <h4 className="font-medium">Practise your corrected lines</h4>
      <p className="text-xs text-muted">
        Deterministic text differences only. Edits can reflect your wording or formatting, not a
        mistaken OCR token or handwriting illegibility. No handwriting assessment, confidence or
        score.
      </p>
      <Button type="button" variant="secondary" disabled={disabled} onClick={compare}>
        Compare corrected text for practice
      </Button>
      {diff?.status === 'unchanged' && (
        <p role="status" className="text-sm">
          No changed text lines to practise.
        </p>
      )}
      {diff?.status === 'bounds' && (
        <p role="status" className="text-sm">
          Changes exceed the bounded worksheet size. No partial comparison was generated.
        </p>
      )}
      {diff?.status === 'changed' && (
        <>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={disabled}
              checked={confirmed}
              onChange={(event) => {
                invalidateSheet()
                setConfirmed(event.target.checked)
                setSelected([])
              }}
            />
            I checked these corrections against my selected PDF and want to practise them.
          </label>
          <div className="max-h-72 space-y-2 overflow-auto">
            {diff.blocks.map((block, index) => (
              <div className="rounded border border-line p-2 space-y-1 text-sm" key={index}>
                {block.machine.length > 0 && (
                  <>
                    <p className="font-medium">Changed or removed machine lines</p>
                    <p className="whitespace-pre-wrap break-words">{block.machine.join('\n')}</p>
                  </>
                )}
                {block.corrected.length > 0 && (
                  <p className="font-medium">Changed or added corrected lines</p>
                )}
                {block.corrected.map((line) => (
                  <label
                    className="flex items-start gap-2 whitespace-pre-wrap break-words"
                    key={line.id}
                  >
                    <input
                      type="checkbox"
                      disabled={
                        !confirmed ||
                        disabled ||
                        !line.text.trim() ||
                        (!selected.includes(line.id) && selected.length >= MAX_PRACTICE_LINES)
                      }
                      checked={selected.includes(line.id)}
                      onChange={(event) => change(line.id, event.target.checked)}
                    />
                    {line.text.trim()
                      ? line.text
                      : '(Blank or whitespace-only change; no practice line)'}
                  </label>
                ))}
                {!block.corrected.length && (
                  <p className="text-xs text-muted">
                    Deletion only; no corrected line to practise.
                  </p>
                )}
              </div>
            ))}
          </div>
          <Button
            type="button"
            disabled={!confirmed || !selected.length || disabled}
            onClick={makeSheet}
          >
            Create printable text practice sheet ({selected.length}/{MAX_PRACTICE_LINES})
          </Button>
          {sheet && (
            <>
              <label className="block text-sm">
                Selected practice worksheet
                <textarea
                  readOnly
                  value={sheet}
                  rows={8}
                  className="mt-1 block w-full rounded border border-line bg-surface p-2"
                />
              </label>
              <p className="text-xs text-muted">
                Only selected corrected text is included. Copy into your own printable note if
                desired; this app does not save or print it. Clipboard contents can remain until
                replaced.
              </p>
              <Button
                type="button"
                variant="secondary"
                disabled={disabled}
                onClick={() => void copy()}
              >
                Copy selected practice worksheet
              </Button>
            </>
          )}
          {copyStatus && (
            <p className="text-sm" role="status">
              {copyStatus}
            </p>
          )}
        </>
      )}
    </section>
  )
}
