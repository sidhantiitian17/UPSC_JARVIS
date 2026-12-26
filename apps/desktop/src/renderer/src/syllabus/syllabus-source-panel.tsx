import { useEffect, useRef, useState } from 'react'
import { useSyllabusText } from '../i18n/screens/syllabus'
import {
  api,
  listChunks,
  listDocuments,
  type ChunkInfo,
  type LibraryDocument,
  type SyllabusNode
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { recheckPassage, type CheckedPassage } from '../reader/checked-source'

const NOTICE =
  'https://upsc.gov.in/uploads/2026/05/Civil-Services-Preliminary-Examination-2026-Notice-E.pdf'

type Source = CheckedPassage & { node_revision: string; mapping_revision: string | null }
type Result = {
  status: 'page-not-verified' | 'owner-mapped'
  source: Source | null
  mapping_revision: string | null
  invalid_mapping: boolean
  pending_reconfirmation?: boolean
}

function flatten(nodes: SyllabusNode[]): SyllabusNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)])
}

function Mapping({ node }: { node: SyllabusNode }): React.JSX.Element {
  const tx = useSyllabusText()
  const endpoint = '/syllabus/source-reference/' + encodeURIComponent(node.id)
  const { requestReader } = useGate()
  const [result, setResult] = useState<Result | null>(null)
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [doc, setDoc] = useState('')
  const [page, setPage] = useState('1')
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [preview, setPreview] = useState<Source | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [clearRevision, setClearRevision] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const generation = useRef(0)

  useEffect(() => {
    const id = ++generation.current
    Promise.all([api<Result>('GET', endpoint), listDocuments()])
      .then(([status, documents]) => {
        if (generation.current === id) {
          setResult(status)
          setDocs(documents)
        }
      })
      .catch(() => generation.current === id && setError(true))
    return () => {
      generation.current++
    }
  }, [endpoint])

  async function run(action: (live: () => boolean) => Promise<void>): Promise<void> {
    setError(false)
    setBusy(true)
    const id = ++generation.current
    const live = (): boolean => generation.current === id
    try {
      await action(live)
    } catch {
      if (live()) setError(true)
    } finally {
      if (live()) setBusy(false)
    }
  }

  function reset(): void {
    generation.current++
    setChunks([])
    setPreview(null)
    setConfirmed(false)
    setBusy(false)
  }

  return (
    <div className="space-y-3">
      <p className="font-medium">{node.title}</p>
      <p className="text-sm text-muted">
        {result?.status === 'owner-mapped' ? tx('sourceMapped') : tx('pageNotVerified')}
      </p>
      {result?.source && (
        <div className="rounded border border-line p-3 space-y-2">
          <p className="text-xs text-muted">{tx('editionPage', { page: result.source.page })}</p>
          <blockquote className="whitespace-pre-wrap break-words">{result.source.quote}</blockquote>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async (live) => {
                const fresh = await api<Result>('GET', endpoint)
                if (!live()) return
                if (
                  !fresh.source ||
                  !fresh.mapping_revision ||
                  fresh.mapping_revision !== result.mapping_revision ||
                  fresh.source.source_digest !== result.source?.source_digest
                ) {
                  setResult(fresh)
                  throw new Error('Source changed')
                }
                const citation: CheckedPassage = {
                  ...fresh.source,
                  syllabus_reference: {
                    node_id: node.id,
                    node_revision: fresh.source.node_revision,
                    mapping_revision: fresh.mapping_revision
                  }
                }
                await recheckPassage(citation)
                if (live())
                  requestReader({
                    documentId: citation.document_id,
                    page: citation.page,
                    citation
                  })
              })
            }
          >
            {tx('openLocalPage')}
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async (live) => {
                await api('DELETE', endpoint, {
                  expected_mapping_revision: result.mapping_revision
                })
                const fresh = await api<Result>('GET', endpoint)
                if (live()) setResult(fresh)
              })
            }
          >
            {tx('removeMapping')}
          </Button>
        </div>
      )}
      {result?.status === 'page-not-verified' &&
        !result.source &&
        (result.invalid_mapping || result.pending_reconfirmation) &&
        result.mapping_revision && (
          <div className="rounded border border-line p-3 space-y-2">
            <p className="text-sm">
              {result.invalid_mapping ? tx('invalidMapping') : tx('reconfirmMapping')}
            </p>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={busy}
                checked={clearRevision === result.mapping_revision}
                onChange={(e) =>
                  setClearRevision(e.target.checked ? result.mapping_revision : null)
                }
              />
              {result.invalid_mapping ? tx('invalidConfirm') : tx('historicalConfirm')}
            </label>
            <Button
              disabled={busy || clearRevision !== result.mapping_revision}
              onClick={() =>
                void run(async (live) => {
                  await api('DELETE', endpoint, {
                    expected_mapping_revision: clearRevision
                  })
                  const fresh = await api<Result>('GET', endpoint)
                  if (live()) {
                    setResult(fresh)
                    setClearRevision(null)
                    setPreview(null)
                    setConfirmed(false)
                  }
                })
              }
            >
              {result.invalid_mapping ? tx('clearInvalid') : tx('clearHistorical')}
            </Button>
          </div>
        )}
      <label className="block">
        {tx('pdfEdition')}
        <select
          value={doc}
          disabled={busy}
          onChange={(e) => {
            reset()
            setDoc(e.target.value)
          }}
        >
          <option value="">{tx('chooseEdition')}</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {tx('pdfPage')}
        <input
          type="number"
          min={1}
          value={page}
          disabled={busy}
          onChange={(e) => {
            reset()
            setPage(e.target.value)
          }}
        />
      </label>
      <Button
        disabled={busy || !doc || !/^[1-9][0-9]*$/.test(page)}
        onClick={() =>
          void run(async (live) => {
            const data = await listChunks(Number(doc), Number(page))
            if (live()) {
              setChunks(data)
              setPreview(null)
              setConfirmed(false)
            }
          })
        }
      >
        {tx('loadParagraphs')}
      </Button>
      {chunks.map((chunk) => (
        <Button
          key={chunk.id}
          disabled={busy}
          onClick={() =>
            void run(async (live) => {
              const source = await api<Source>('POST', endpoint + '/preview', {
                document_id: Number(doc),
                chunk_id: chunk.id
              })
              if (live()) {
                if (!result || source.mapping_revision !== result.mapping_revision) {
                  const fresh = await api<Result>('GET', endpoint)
                  if (live()) {
                    setResult(fresh)
                    setPreview(null)
                    setConfirmed(false)
                  }
                  throw new Error('Mapping changed')
                }
                setPreview(source)
                setConfirmed(false)
              }
            })
          }
        >
          {tx('paragraphPreview', { paragraph: chunk.ordinal + 1 })}
        </Button>
      ))}
      {preview && (
        <div className="space-y-2">
          <p className="font-medium">{tx('pagePassage', { page: preview.page })}</p>
          <blockquote className="whitespace-pre-wrap">{preview.quote}</blockquote>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {tx('mappingConfirm')}
          </label>
          <Button
            disabled={!confirmed || busy}
            onClick={() =>
              void run(async (live) => {
                const saved = await api<Result>('PUT', endpoint, {
                  document_id: preview.document_id,
                  chunk_id: preview.chunk_id,
                  source_digest: preview.source_digest,
                  node_revision: preview.node_revision,
                  expected_mapping_revision: preview.mapping_revision,
                  confirmed: true
                })
                if (live()) {
                  setResult(saved)
                  setPreview(null)
                  setConfirmed(false)
                }
              })
            }
          >
            {tx('saveMapping')}
          </Button>
        </div>
      )}
      {error && <p role="alert">{tx('sourceChanged')}</p>}
    </div>
  )
}

export function SyllabusSourcePanel({ tree }: { tree: SyllabusNode[] }): React.JSX.Element {
  const tx = useSyllabusText()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const nodes = flatten(tree)
  const node = nodes.find((entry) => entry.id === selected)
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">{tx('sourceHeading')}</h2>
      <a href={NOTICE} target="_blank" rel="noreferrer" className="underline">
        {tx('officialNotice')}
      </a>
      <p className="text-sm text-muted">{tx('sourceMeaning')}</p>
      <Button onClick={() => setOpen(!open)}>
        {open ? tx('closeEvidence') : tx('mapPassage')}
      </Button>
      {open && (
        <>
          <label className="block">
            {tx('sourceNode')}
            <select value={selected} onChange={(e) => setSelected(e.target.value)}>
              <option value="">{tx('chooseNode')}</option>
              {nodes.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title} ({entry.id})
                </option>
              ))}
            </select>
          </label>
          {node && <Mapping key={node.id + node.title} node={node} />}
        </>
      )}
    </Card>
  )
}
