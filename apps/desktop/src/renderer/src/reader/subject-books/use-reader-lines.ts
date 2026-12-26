import { useCallback, useEffect, useState } from 'react'
import {
  addLine,
  deleteLine,
  getLines,
  markLine,
  reasonOr,
  type AnswerPoint,
  type LineKind,
  type ReaderLine
} from '../../api/subject-books'
import { useSubjectText } from '../../i18n/screens/subject-books'

export type NewLine = {
  page: number
  quote: string
  occurrence: number
  kind: LineKind
  question?: string
  answer?: AnswerPoint[]
}

export type ReaderLines = {
  /** Open doubts first. */
  lines: ReaderLine[]
  message: string
  add: (book: { documentId: number; sha256: string }, line: NewLine) => Promise<boolean>
  mark: (line: ReaderLine, done: boolean) => Promise<void>
  remove: (line: ReaderLine) => Promise<void>
}

/** Bookmarks and doubts on lines, of all books. */
export function useReaderLines(): ReaderLines {
  const txt = useSubjectText()
  const [lines, setLines] = useState<ReaderLine[]>([])
  const [message, setMessage] = useState('')

  const load = useCallback(() => getLines().then(setLines), [])
  useEffect(() => {
    load().catch(() => undefined) // The book can be read without them.
  }, [load])

  const run = async (work: () => Promise<unknown>, said = ''): Promise<boolean> => {
    let ok = true
    try {
      await work()
      setMessage(said)
    } catch (problem) {
      ok = false
      setMessage(reasonOr(problem, txt('saveFailed')))
    }
    await load().catch(() => undefined)
    return ok
  }

  return {
    lines,
    message,
    add: ({ documentId, sha256 }, { question = '', answer = [], ...line }) =>
      run(
        () => addLine({ document_id: documentId, book_sha256: sha256, question, answer, ...line }),
        txt(line.kind === 'doubt' ? 'doubtSaved' : 'bookmarkSaved')
      ),
    mark: async (line, done) => void (await run(() => markLine(line, done))),
    remove: async (line) => void (await run(() => deleteLine(line)))
  }
}
