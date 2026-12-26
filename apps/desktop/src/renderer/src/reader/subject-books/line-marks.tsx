import { Bookmark, CircleHelp } from 'lucide-react'
import { useLayoutEffect, useState, type RefObject } from 'react'
import type { ReaderLine } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { useSubjectText } from '../../i18n/screens/subject-books'
import type { CitationRect } from '../citation-highlight'
import { MAX_QUOTE, markRects, type PickedText } from '../text-marks'
import type { ReaderLines } from './use-reader-lines'

const short = (raw: string, length = 90): string => {
  const text = raw.replace(/\ufffe\s*/g, '').replace(/\s+/g, ' ')
  return text.length > length ? `${text.slice(0, length)}…` : text
}

/** What can be done with the selected line, beside highlighting it. */
export function LineActions({
  picked,
  onSave,
  onAsk
}: {
  picked: PickedText
  onSave: (kind: ReaderLine['kind']) => void
  onAsk: () => void
}): React.JSX.Element {
  const txt = useSubjectText()
  const tooLong = picked.quote.length > MAX_QUOTE
  return (
    <>
      <Button disabled={tooLong} onClick={() => onSave('bookmark')}>
        {txt('bookmark')}
      </Button>
      <Button disabled={tooLong} onClick={() => onSave('doubt')}>
        {txt('doubt')}
      </Button>
      <Button disabled={tooLong} onClick={onAsk}>
        {txt('askLine')}
      </Button>
    </>
  )
}

/** A small sign in the margin beside each bookmarked or doubted line of the finished page. */
export function LineSigns({
  lines,
  textRef,
  stageRef
}: {
  lines: ReaderLine[]
  textRef: RefObject<HTMLDivElement | null>
  stageRef: RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const [signs, setSigns] = useState<{ line: ReaderLine; rect: CitationRect }[]>([])
  useLayoutEffect(() => {
    const text = textRef.current
    const stage = stageRef.current
    if (!text || !stage) return
    setSigns(
      lines.flatMap((line) => {
        const [rect] = markRects(text, stage, line)
        return rect ? [{ line, rect }] : []
      })
    )
  }, [lines, textRef, stageRef])
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {signs.map(({ line, rect }) => {
        const Icon = line.kind === 'doubt' ? CircleHelp : Bookmark
        return (
          <Icon
            key={line.id}
            data-testid={`line-${line.kind}`}
            size={18}
            className={`absolute ${line.kind === 'doubt' && !line.done ? 'text-warning' : 'text-accent'}`}
            style={{
              top: rect.top,
              left: Math.max(2, rect.left - (line.kind === 'doubt' ? 24 : 44))
            }}
          />
        )
      })}
    </div>
  )
}

/** Saved lines, with the way back to each. */
export function LineList({
  api,
  lines,
  withTitle = false,
  onOpen
}: {
  api: Pick<ReaderLines, 'mark' | 'remove'>
  lines: ReaderLine[]
  withTitle?: boolean
  onOpen: (line: ReaderLine) => void
}): React.JSX.Element {
  const txt = useSubjectText()
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {lines.map((line) => {
        const about = { page: line.page, quote: short(line.quote, 40) }
        const label =
          line.kind === 'bookmark' ? 'lineBookmark' : line.done ? 'lineDone' : 'lineDoubt'
        return (
          <li key={line.id} className="rounded-lg border border-line p-2">
            <p className="text-xs text-muted wrap-anywhere">
              {withTitle && `${line.title} · `}
              {txt(label, { page: line.page })}
            </p>
            <blockquote className="border-l-4 border-accent pl-2 break-words">
              {short(line.quote, 200)}
            </blockquote>
            {line.question && <p className="mt-1 break-words">{line.question}</p>}
            {line.answer.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-muted">
                {line.answer.map((point, n) => (
                  <li key={n} className="break-words">
                    {point.text} ({txt('source', { title: point.title, page: point.page })})
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-1 flex flex-wrap gap-1">
              <Button
                variant="ghost"
                aria-label={txt('openLineAria', about)}
                onClick={() => onOpen(line)}
              >
                {txt('openLine')}
              </Button>
              {line.kind === 'doubt' && (
                <Button variant="ghost" onClick={() => void api.mark(line, !line.done)}>
                  {txt(line.done ? 'reopen' : 'understood')}
                </Button>
              )}
              <Button
                variant="ghost"
                aria-label={txt('deleteLineAria', about)}
                onClick={() => void api.remove(line)}
              >
                {txt('deleteLine')}
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
