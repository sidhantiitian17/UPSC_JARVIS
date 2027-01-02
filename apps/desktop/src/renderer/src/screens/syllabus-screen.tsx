import { useEffect, useRef, useState } from 'react'
import { useSyllabusText } from '../i18n/screens/syllabus'
import { CustomOptionalPreview } from '../syllabus/custom-optional-preview'
import { Link } from 'react-router-dom'
import {
  ApiError,
  getCoverage,
  getSyllabusTree,
  reloadSyllabus,
  type NodeCoverage,
  type SyllabusNode
} from '../api/client'
import {
  getOptionalStatus,
  getOwnerStatus,
  type OptionalStatus,
  type OwnerStatus
} from '../api/syllabus-owner'
import { EmptyState } from '../components/empty-state'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { OptionalVersions } from '../syllabus/optional-versions'
import { OwnerReviewPanel } from '../syllabus/owner-review-panel'
import { OwnerStatusCard } from '../syllabus/owner-status-card'
import { SyllabusCover } from '../syllabus/syllabus-cover'
import { CheckedSyllabusHeatmap } from '../syllabus/syllabus-heatmap'
import { SyllabusSourcePanel } from '../syllabus/syllabus-source-panel'
import { SyllabusMindMap } from '../syllabus/syllabus-mind-map'

/** Paths come from the displayed ontology edges, not a prefix convention on node IDs. */
function findSyllabusBranch(tree: SyllabusNode[], id: string): SyllabusNode[] | null {
  for (const node of tree) {
    if (node.id === id) return [node]
    const found = findSyllabusBranch(node.children, id)
    if (found) return [node, ...found]
  }
  return null
}

const KIND_LABEL = ['paper', 'subject', 'topic', 'microtheme', 'thinker', 'concept'] as const

type SyllabusError = { key: 'loadError' | 'reloadError' } | { key: 'ontologyError'; detail: string }

function reloadError(e: unknown): SyllabusError {
  if (e instanceof ApiError && e.status === 422) {
    const detail = (e.body as { detail?: string } | null)?.detail
    return { key: 'ontologyError', detail: detail ?? '' }
  }
  return { key: 'reloadError' }
}

type CoverageMap = Map<string, NodeCoverage>

function Verified({
  c,
  title
}: {
  c: NodeCoverage | undefined
  title: string
}): React.JSX.Element | null {
  const tx = useSyllabusText()
  if (!c || (c.verified_pages === 0 && c.percent === null)) return null
  return (
    <span className="ml-auto flex items-center gap-2 text-xs text-muted">
      <span>{tx('pagesVerified', { pages: c.verified_pages })}</span>
      {c.percent !== null && (
        <>
          <span
            role="progressbar"
            aria-label={tx('ariaVerified', { title })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={c.percent}
            className="inline-block h-2 w-24 overflow-hidden rounded-full bg-surface-2"
          >
            <span className="block h-full bg-accent" style={{ width: `${c.percent}%` }} />
          </span>
          <span>{tx('percentVerified', { percent: c.percent })}</span>
        </>
      )}
    </span>
  )
}

function TreeNode({
  node,
  depth,
  coverage,
  onMap,
  onReview
}: {
  node: SyllabusNode
  depth: number
  coverage: CoverageMap
  onMap: (id: string, trigger: HTMLButtonElement) => void
  onReview: (id: string, trigger: HTMLButtonElement) => void
}): React.JSX.Element {
  const tx = useSyllabusText()
  const [open, setOpen] = useState(depth === 0)
  const hasChildren = node.children.length > 0
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={false}>
      <div className="flex flex-wrap items-center gap-2 py-1" style={{ paddingLeft: depth * 20 }}>
        {hasChildren ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={tx(open ? 'collapse' : 'expand', { title: node.title })}
            onClick={() => setOpen(!open)}
            className="inline-flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-surface-2"
          >
            <span aria-hidden>{open ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span className="inline-block h-8 w-8" aria-hidden />
        )}
        <span className="font-medium">{node.title}</span>
        <span className="text-xs text-muted">
          {KIND_LABEL.map((kind) => (kind === node.kind ? tx(kind) : null)).find(Boolean) ??
            node.kind}
        </span>
        <span
          className="rounded border border-line px-1.5 text-xs text-muted"
          title={node.reviewed ? tx('ownerReviewed') : tx('ownerDraft')}
        >
          {tx(node.reviewed ? 'reviewed' : 'draft')}
        </span>
        <Link
          to={`/ca/topic/${encodeURIComponent(node.id)}`}
          className="text-xs text-accent underline underline-offset-4"
          aria-label={tx('headlinesAria', { title: node.title })}
        >
          {tx('headlines')}
        </Link>
        <button
          type="button"
          className="min-h-8 text-xs text-accent underline underline-offset-4"
          aria-label={tx('mindMapAria', { title: node.title })}
          onClick={(event) => onMap(node.id, event.currentTarget)}
        >
          {tx('mindMap')}
        </button>
        <button
          type="button"
          className="min-h-8 text-xs text-accent underline underline-offset-4"
          aria-label={tx('reviewAria', { title: node.title })}
          onClick={(event) => onReview(node.id, event.currentTarget)}
        >
          {tx('review')}{' '}
        </button>
        {node.target_pages ? (
          <span className="text-xs text-muted">
            {tx('targetPages', { pages: node.target_pages })}
          </span>
        ) : null}
        <Verified c={coverage.get(node.id)} title={node.title} />
      </div>
      {hasChildren && open && (
        <ul role="group">
          {node.children.map((c) => (
            <TreeNode
              key={c.id}
              node={c}
              depth={depth + 1}
              coverage={coverage}
              onMap={onMap}
              onReview={onReview}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

export function SyllabusScreen(): React.JSX.Element {
  const tx = useSyllabusText()
  const [tree, setTree] = useState<SyllabusNode[] | null>(null)
  const [error, setError] = useState<SyllabusError | null>(null)
  const [reloading, setReloading] = useState(false)
  const [coverage, setCoverage] = useState<CoverageMap>(new Map())
  const [mappedId, setMappedId] = useState<string | null>(null)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [owner, setOwner] = useState<OwnerStatus | null>(null)
  const [optional, setOptional] = useState<OptionalStatus | null>(null)
  const [coverageRevision, setCoverageRevision] = useState(0)
  const [heatmap, setHeatmap] = useState(false)
  const mapTrigger = useRef<HTMLButtonElement | null>(null)
  const screenHeading = useRef<HTMLHeadingElement>(null)
  const mappedBranch = tree && mappedId ? findSyllabusBranch(tree, mappedId) : null
  const mappedNode = mappedBranch?.at(-1)

  useEffect(() => {
    if (!mappedId && !reviewId && mapTrigger.current) {
      const nextFocus = mapTrigger.current.isConnected ? mapTrigger.current : screenHeading.current
      nextFocus?.focus()
      mapTrigger.current = null
    }
  }, [mappedId, reviewId])

  const openMindMap = (id: string, trigger: HTMLButtonElement): void => {
    mapTrigger.current = trigger
    setMappedId(id)
  }

  const openReview = (id: string, trigger: HTMLButtonElement): void => {
    mapTrigger.current = trigger
    setReviewId(id)
  }

  /** Everything on this screen that a review, target, reload or optional switch can change. */
  const refresh = async (): Promise<void> => {
    const [nextTree, nextCoverage, nextOwner, nextOptional] = await Promise.all([
      getSyllabusTree(),
      getCoverage(),
      getOwnerStatus(),
      getOptionalStatus()
    ])
    setCoverageRevision((revision) => revision + 1)
    setTree(nextTree)
    setMappedId((id) => (id && findSyllabusBranch(nextTree, id) ? id : null))
    setReviewId((id) => (id && findSyllabusBranch(nextTree, id) ? id : null))
    setCoverage(new Map(nextCoverage.map((x) => [x.id, x])))
    setOwner(nextOwner)
    setOptional(nextOptional)
  }

  useEffect(() => {
    let alive = true
    getSyllabusTree()
      .then((t) => alive && setTree(t))
      .catch(() => alive && setError({ key: 'loadError' }))
    getCoverage()
      .then((c) => alive && setCoverage(new Map(c.map((x) => [x.id, x]))))
      .catch(() => undefined) // the tree is still useful without progress numbers
    getOwnerStatus()
      .then((s) => alive && setOwner(s))
      .catch(() => undefined)
    getOptionalStatus()
      .then((s) => alive && setOptional(s))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const reload = async (): Promise<void> => {
    setReloading(true)
    setError(null)
    try {
      await reloadSyllabus()
      await refresh()
    } catch (e) {
      setError(reloadError(e))
    } finally {
      setReloading(false)
    }
  }

  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 ref={screenHeading} tabIndex={-1} className="text-3xl font-semibold tracking-tight">
            {tx('heading')}
          </h1>
          <p className="mt-1 text-muted">{tx('description')}</p>
        </div>
        {tree && tree.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button aria-pressed={heatmap} onClick={() => setHeatmap(!heatmap)}>
              {tx('heatmap')}
            </Button>
            <Button onClick={reload} disabled={reloading} aria-label={tx('reloadAria')}>
              {tx('reload')}
            </Button>
          </div>
        )}
      </header>

      {heatmap && tree && tree.length > 0 && !mappedNode && !reviewId && (
        <CheckedSyllabusHeatmap tree={tree} revision={coverageRevision} />
      )}


      {tree && tree.length > 0 && (
        <div hidden={Boolean(mappedNode || reviewId)}>
          <SyllabusCover revision={coverageRevision} onReviewed={refresh} />
        </div>
      )}
      {owner?.available && !reviewId && !mappedNode && (
        <OwnerStatusCard status={owner} onStatus={setOwner} onReview={openReview} />
      )}
      {!mappedNode && !reviewId && (
        <CustomOptionalPreview disabled={reloading} onSaved={setOptional} />
      )}
      {optional?.versions && !mappedNode && !reviewId && (
        <OptionalVersions status={optional} onStatus={setOptional} onSwitched={refresh} />
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {error.key === 'ontologyError'
            ? tx(error.key, { detail: error.detail || tx('invalidOntology') })
            : tx(error.key)}
        </div>
      )}

      {tree && tree.length === 0 && (
        <EmptyState
          title={tx('emptyTitle')}
          body={tx('emptyBody')}
          action={
            <Button
              variant="primary"
              onClick={reload}
              disabled={reloading}
              aria-label={tx('reloadAria')}
            >
              {tx('primaryAction')}
            </Button>
          }
        />
      )}

      {reviewId && (
        <OwnerReviewPanel
          key={reviewId}
          nodeId={reviewId}
          onChanged={refresh}
          onClose={() => setReviewId(null)}
        />
      )}
      {tree && tree.length > 0 && (
        <Card hidden={Boolean(mappedNode || reviewId)}>
          <ul role="tree" aria-label={tx('heading')}>
            {tree.map((n) => (
              <TreeNode
                key={n.id}
                node={n}
                depth={0}
                coverage={coverage}
                onMap={openMindMap}
                onReview={openReview}
              />
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{tx('draftMeaning')}</p>
        </Card>
      )}
      {tree && tree.length > 0 && <SyllabusSourcePanel tree={tree} />}
      {mappedNode && mappedBranch && (
        <SyllabusMindMap
          node={mappedNode}
          ancestors={mappedBranch.slice(0, -1)}
          onNavigate={setMappedId}
          onClose={() => setMappedId(null)}
        />
      )}
    </section>
  )
}
