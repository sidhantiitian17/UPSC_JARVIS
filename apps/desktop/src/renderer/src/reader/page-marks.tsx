import { useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react'
import { useLocale } from '../i18n/locale-context'
import { READER_MARKS_MESSAGES, type ReaderMarksMessageKey } from '../i18n/screens/reader-marks'
import { screenText } from '../i18n/screens/types'
import { Button } from '../components/ui/button'
import type { CitationRect } from './citation-highlight'
import { MAX_QUOTE, findMark, markRects, pickText, type PickedText } from './text-marks'
import type { PageMarks, PageMarksApi, ReaderHighlight } from './use-page-marks'

type LayerRefs = {
  textRef: RefObject<HTMLDivElement | null>
  stageRef: RefObject<HTMLDivElement | null>
}

/** Draws the marks over the finished page. Mount it only while the text layer belongs to `marks`. */
export function MarkOverlay({
  marks,
  textRef,
  stageRef
}: LayerRefs & { marks: PageMarks }): React.JSX.Element {
  const [drawn, setDrawn] = useState<{ id: string; paragraph: boolean; rects: CitationRect[] }[]>(
    []
  )
  useLayoutEffect(() => {
    const text = textRef.current
    const stage = stageRef.current
    if (!text || !stage) return
    const measure = (mark: PickedText): CitationRect[] => markRects(text, stage, mark)
    setDrawn([
      ...marks.paragraph_notes.map((n) => ({
        id: n.id,
        paragraph: true,
        // A paragraph that stands twice on the page is listed, but not drawn at a guessed place.
        rects: findMark(text, { quote: n.quote, occurrence: 1 }).length
          ? []
          : measure({ quote: n.quote, occurrence: 0 })
      })),
      ...marks.highlights.map((h) => ({ id: h.id, paragraph: false, rects: measure(h) }))
    ])
  }, [marks, textRef, stageRef])
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {drawn.flatMap(({ id, paragraph, rects }) =>
        rects.map((rect, index) => (
          <div
            key={`${id}:${index}`}
            data-testid={paragraph ? 'paragraph-note-rect' : 'highlight-rect'}
            className={
              paragraph
                ? 'absolute border-b-2 border-accent'
                : 'absolute rounded-sm bg-yellow-400/40'
            }
            style={rect}
          />
        ))
      )}
    </div>
  )
}

/** Text the owner has selected on the page. It stays while they write a note elsewhere. */
function usePickedText(
  { textRef }: Pick<LayerRefs, 'textRef'>,
  ready: boolean
): [PickedText | null, () => void] {
  const [picked, setPicked] = useState<PickedText | null>(null)
  useEffect(() => {
    if (!ready) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = (): void => {
      const root = textRef.current
      const selection = document.getSelection()
      if (!root || !selection?.rangeCount) return
      const range = selection.getRangeAt(0)
      if (range.collapsed) {
        if (root.contains(range.startContainer)) setPicked(null)
      } else {
        const next = pickText(root, range)
        if (next) setPicked(next)
      }
    }
    const later = (): void => {
      clearTimeout(timer)
      timer = setTimeout(read, 150)
    }
    document.addEventListener('selectionchange', later)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', later)
    }
  }, [ready, textRef])
  const clear = (): void => {
    document.getSelection()?.removeAllRanges()
    setPicked(null)
  }
  return [picked, clear]
}

const snippet = (raw: string): string => {
  const text = raw.replace(/\ufffe\s*/g, '') // PDFium's mark for a word split at the end of a line
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}
function useMarksCopy(): (
  key: ReaderMarksMessageKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(READER_MARKS_MESSAGES, locale, key, vars)
}
const NOTE_BOX = 'min-h-10 w-full rounded-lg border border-line bg-app-bg p-2 text-sm'

function HighlightItem({
  highlight,
  api: marks
}: {
  highlight: ReaderHighlight
  api: PageMarksApi
}): React.JSX.Element {
  const copy = useMarksCopy()
  const [mode, setMode] = useState<'show' | 'edit' | 'delete'>('show')
  const [note, setNote] = useState(highlight.note)
  const [busy, setBusy] = useState(false)
  const run = async (work: () => Promise<boolean>): Promise<void> => {
    setBusy(true)
    if (await work()) setMode('show')
    setBusy(false)
  }
  const name = snippet(highlight.quote)
  return (
    <li className="rounded-lg border border-line p-2">
      <blockquote className="border-l-4 border-yellow-400 pl-2 break-words">{name}</blockquote>
      {mode === 'edit' ? (
        <textarea
          aria-label={copy('note')}
          className={`mt-2 ${NOTE_BOX}`}
          maxLength={1000}
          value={note}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
        />
      ) : (
        highlight.note && <p className="mt-1 whitespace-pre-wrap break-words">{highlight.note}</p>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
        {mode === 'show' && (
          <>
            <Button
              variant="ghost"
              aria-label={copy('editNoteOf', { name })}
              onClick={() => {
                setNote(highlight.note)
                setMode('edit')
              }}
            >
              {copy(highlight.note ? 'editNote' : 'addNote')}
            </Button>
            <Button
              variant="ghost"
              aria-label={copy('deleteOf', { name })}
              onClick={() => setMode('delete')}
            >
              {copy('delete')}
            </Button>
          </>
        )}
        {mode === 'edit' && (
          <Button disabled={busy} onClick={() => run(() => marks.editNote(highlight, note))}>
            {copy('saveNote')}
          </Button>
        )}
        {mode === 'delete' && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => run(() => marks.remove(highlight))}
          >
            {copy('confirmDelete')}
          </Button>
        )}
        {mode !== 'show' && (
          <Button variant="ghost" disabled={busy} onClick={() => setMode('show')}>
            {copy('cancel')}
          </Button>
        )}
      </div>
    </li>
  )
}

/** Highlight button for the current selection, and the list of marks on this page. */
export function PageMarksBar({
  api: marks,
  ready,
  textRef,
  actions
}: Pick<LayerRefs, 'textRef'> & {
  api: PageMarksApi
  ready: boolean
  /** Further things to do with the selected words and the note beside them. */
  actions?: (picked: PickedText, note: string, done: () => void) => ReactNode
}): React.JSX.Element {
  const copy = useMarksCopy()
  const [picked, clear] = usePickedText({ textRef }, ready)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const tooLong = !!picked && picked.quote.length > MAX_QUOTE
  const count = marks.marks
    ? marks.marks.highlights.length + marks.marks.paragraph_notes.length + marks.marks.hidden_notes
    : 0
  const done = (): void => {
    setNote('')
    clear()
  }
  const save = async (): Promise<void> => {
    if (!picked || busy) return
    setBusy(true)
    if (await marks.add(picked, note.trim())) done()
    setBusy(false)
  }
  return (
    <section aria-label={copy('highlights')} className="shrink-0 text-sm">
      {picked && (
        <div className="mb-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-2">
          <p className="min-w-40 flex-1 break-words">
            <span className="text-muted">{copy('selected')}</span>“{snippet(picked.quote)}”
          </p>
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted">
            {copy('optionalNote')}
            <textarea
              className={`${NOTE_BOX} text-fg`}
              rows={1}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button variant="primary" disabled={busy || tooLong} onClick={() => void save()}>
            {copy('highlight')}
          </Button>
          {actions?.(picked, note.trim(), done)}
          <Button variant="ghost" disabled={busy} onClick={clear}>
            {copy('dismiss')}
          </Button>
          {tooLong && <p className="w-full text-danger">{copy('shorter')}</p>}
        </div>
      )}
      {marks.message && (
        <p role="status" className="mb-1 break-words">
          {marks.message}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-muted">{copy('marksCount', { count })}</summary>
        <div className="mt-1 max-h-56 overflow-auto">
          {count === 0 && <p className="text-muted">{copy('emptyMarks')}</p>}
          <ul className="flex flex-col gap-2">
            {marks.marks?.highlights.map((h) => (
              <HighlightItem key={`${h.id}:${h.version}`} highlight={h} api={marks} />
            ))}
            {marks.marks?.paragraph_notes.map((n) => (
              <li key={n.id} className="rounded-lg border border-line p-2">
                <p className="text-xs text-muted">
                  {copy('paragraphNote', { ordinal: n.ordinal + 1 })}
                </p>
                <blockquote className="border-l-4 border-accent pl-2 break-words">
                  {snippet(n.quote)}
                </blockquote>
                {n.note && <p className="mt-1 whitespace-pre-wrap break-words">{n.note}</p>}
              </li>
            ))}
          </ul>
          {!!marks.marks?.hidden_notes && (
            <p className="mt-2 text-muted">
              {copy('hiddenNotes', { count: marks.marks.hidden_notes })}
            </p>
          )}
          <Button className="mt-2" onClick={() => void marks.toVault()}>
            {copy('vaultSave')}
          </Button>
        </div>
      </details>
    </section>
  )
}
