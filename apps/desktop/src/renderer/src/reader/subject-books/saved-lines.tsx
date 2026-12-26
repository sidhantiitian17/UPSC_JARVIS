import type { ReaderLine } from '../../api/subject-books'
import { Card } from '../../components/ui/card'
import { useSubjectText } from '../../i18n/screens/subject-books'
import { LineList } from './line-marks'
import { useReaderLines } from './use-reader-lines'

/** Bookmarks and doubts of all books, open doubts first. Hidden until there is one. */
export function SavedLines({
  onOpen
}: {
  onOpen: (line: ReaderLine) => void
}): React.JSX.Element | null {
  const txt = useSubjectText()
  const { lines, message, mark, remove } = useReaderLines()
  if (!lines.length) return null
  const open = lines.filter((line) => line.kind === 'doubt' && !line.done).length
  return (
    <Card>
      <details>
        <summary className="cursor-pointer">
          <h2 className="inline text-xl font-semibold">{txt('linesTitle')}</h2>
          {open > 0 && (
            <span className="ml-2 text-sm text-warning">{txt('openDoubts', { n: open })}</span>
          )}
        </summary>
        <div className="mt-3 max-h-96 overflow-auto">
          <LineList api={{ mark, remove }} lines={lines} withTitle onOpen={onOpen} />
        </div>
      </details>
      {message && (
        <p role="status" className="mt-2 text-sm">
          {message}
        </p>
      )}
    </Card>
  )
}
