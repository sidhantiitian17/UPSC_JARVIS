import { useEffect, useRef, useState } from 'react'
import { api, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { recheckPassage, type CheckedPassage } from './checked-source'
import { EvidencePacketCard } from './evidence-packet-card'
import { SplitView } from './split-view/split-view'

type Status = 'candidate' | 'no-match' | 'no-text' | 'missing' | 'unverified'
type Source = {
  document_id: number
  title: string | null
  status: Status
  passage: CheckedPassage | null
}
type Comparison = { query: string; sources: Source[] }

const messages: Record<Exclude<Status, 'candidate'>, string> = {
  'no-match': 'No lexical candidate in the index. This does not prove the topic is absent.',
  'no-text': 'No readable text layer in the indexed source.',
  missing: 'This indexed book is no longer available.',
  unverified: 'The current PDF edition or exact passage could not be verified.'
}

type BookComparisonProps = {
  docs: Pick<LibraryDocument, 'id' | 'title'>[]
  onOpen: (passage: CheckedPassage) => void
}

export function BookComparison(props: BookComparisonProps): React.JSX.Element | null {
  const { annotationsLocked, privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (annotationsLocked || privacyPending || privacyUncertain) return null
  const identity = JSON.stringify([privacyRevision, props.docs.map(({ id, title }) => [id, title])])
  return <ActiveBookComparison key={identity} {...props} />
}

function ActiveBookComparison({ docs, onOpen }: BookComparisonProps): React.JSX.Element {
  const [selected, setSelected] = useState<number[]>([])
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Comparison | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [splitFor, setSplitFor] = useState<Comparison | null>(null)
  const version = useRef(0)
  useEffect(
    () => () => {
      version.current++
    },
    []
  )
  const invalidate = (): void => {
    version.current++
    setResult(null)
    setBusy(false)
    setError('')
  }
  const request = async (open?: CheckedPassage): Promise<void> => {
    const generation = ++version.current
    setBusy(true)
    setError('')
    try {
      if (open) {
        const checked = await recheckPassage(open)
        if (generation === version.current) onOpen(checked)
      } else {
        setResult(null)
        const data = await api<Comparison>('POST', '/library/compare', {
          document_ids: selected,
          query: query.trim()
        })
        if (generation !== version.current) return
        if (
          data.query !== query.trim() ||
          data.sources.length !== selected.length ||
          data.sources.some(
            (source, index) =>
              source.document_id !== selected[index] ||
              (source.status === 'candidate' &&
                source.passage?.document_id !== source.document_id) ||
              (source.status !== 'candidate' && source.passage !== null)
          )
        ) {
          throw new Error('Comparison response mismatch.')
        }
        setResult(data)
      }
    } catch {
      if (generation !== version.current) return
      setResult(null)
      setError('Could not verify this comparison or passage. Search again before opening a source.')
    } finally {
      if (generation === version.current) setBusy(false)
    }
  }

  const panes = (result?.sources ?? []).flatMap((source) =>
    source.status === 'candidate' && source.passage
      ? [
          {
            key: source.document_id,
            document_id: source.document_id,
            page: source.passage.page,
            title: source.title ?? 'Indexed book',
            quote: source.passage.quote,
            book_sha256: source.passage.book_sha256
          }
        ]
      : []
  )

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Compare local books</h2>
      <p className="text-sm text-muted">
        Select 2–4 indexed books and a topic. Shows verified lexical passages, not a synthesized
        answer or proof of completeness. Nothing is sent to a model.
      </p>
      <fieldset className="max-h-44 overflow-auto text-sm">
        <legend>Select books</legend>
        {docs.map((doc) => (
          <label key={doc.id} className="flex items-center gap-2 py-1">
            <input
              type="checkbox"
              checked={selected.includes(doc.id)}
              disabled={!selected.includes(doc.id) && selected.length >= 4}
              onChange={(event) => {
                invalidate()
                setSelected((previous) =>
                  event.target.checked
                    ? [...previous, doc.id]
                    : previous.filter((id) => id !== doc.id)
                )
              }}
            />
            {doc.title}
          </label>
        ))}
      </fieldset>
      <label className="text-sm">
        Comparison topic or question
        <input
          className="block w-full rounded-lg border border-line bg-surface p-2"
          value={query}
          maxLength={200}
          onChange={(event) => {
            invalidate()
            setQuery(event.target.value)
          }}
        />
      </label>
      <Button
        disabled={
          selected.length < 2 ||
          !query.trim() ||
          busy ||
          selected.some((id) => !docs.some((d) => d.id === id))
        }
        onClick={() => void request()}
      >
        Compare selected books
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {result && splitFor !== result && (
        <div className="grid gap-3 sm:grid-cols-2">
          {result.sources.map((source) => (
            <section key={source.document_id} className="min-w-0 rounded-lg border border-line p-3">
              <h3 className="font-semibold">{source.title ?? 'Unavailable book'}</h3>
              {source.passage && source.status === 'candidate' ? (
                <>
                  <p className="text-xs text-muted">
                    Page {source.passage.page} · paragraph {source.passage.ordinal + 1} · extracted
                    character range {source.passage.char_start}–{source.passage.char_end}
                  </p>
                  <blockquote className="my-2 whitespace-pre-wrap break-words text-sm">
                    {source.passage.quote}
                  </blockquote>
                  <Button disabled={busy} onClick={() => void request(source.passage!)}>
                    Recheck and open page {source.passage.page}
                  </Button>
                </>
              ) : (
                <p className="text-sm text-muted">
                  {source.status === 'candidate' ? 'No verified passage.' : messages[source.status]}
                </p>
              )}
            </section>
          ))}
        </div>
      )}
      {panes.length > 3 && (
        <p className="text-sm text-muted">
          Select at most three books to view the pages side by side.
        </p>
      )}
      {panes.length >= 2 &&
        panes.length <= 3 &&
        (splitFor === result ? (
          <SplitView
            panes={panes}
            onClose={() => {
              setSplitFor(null)
              invalidate()
            }}
          />
        ) : (
          <div>
            <Button onClick={() => setSplitFor(result)}>View pages side by side</Button>
          </div>
        ))}
      {result &&
        splitFor !== result &&
        result.sources.filter((s) => s.status === 'candidate' && s.passage).length >= 2 && (
          <EvidencePacketCard
            candidates={result.sources.flatMap((source) =>
              source.status === 'candidate' && source.passage
                ? [{ title: source.title ?? 'Indexed book', passage: source.passage }]
                : []
            )}
          />
        )}
    </Card>
  )
}
