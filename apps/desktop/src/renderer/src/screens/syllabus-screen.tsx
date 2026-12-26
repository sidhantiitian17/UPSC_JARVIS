import { useEffect, useRef, useState } from 'react'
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
import { SCREEN_META } from '../screens'
import { OptionalVersions } from '../syllabus/optional-versions'
import { OwnerReviewPanel } from '../syllabus/owner-review-panel'
import { OwnerStatusCard } from '../syllabus/owner-status-card'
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

const KIND_LABEL: Record<string, string> = {
  paper: 'Paper',
  subject: 'Subject',
  topic: 'Topic',
  microtheme: 'Micro-theme',
  thinker: 'Thinker',
  concept: 'Concept'
}

function reloadError(e: unknown): string {
  if (e instanceof ApiError && e.status === 422) {
    const detail = (e.body as { detail?: string } | null)?.detail
    return `The syllabus files have a problem: ${detail ?? 'invalid ontology'}`
  }
  return 'Could not reload the syllabus files.'
}

type CoverageMap = Map<string, NodeCoverage>

function Verified({
  c,
  title
}: {
  c: NodeCoverage | undefined
  title: string
}): React.JSX.Element | null {
  if (!c || (c.verified_pages === 0 && c.percent === null)) return null
  return (
    <span className="ml-auto flex items-center gap-2 text-xs text-muted">
      <span>{c.verified_pages} pages verified</span>
      {c.percent !== null && (
        <>
          <span
            role="progressbar"
            aria-label={`${title} verified`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={c.percent}
            className="inline-block h-2 w-24 overflow-hidden rounded-full bg-surface-2"
          >
            <span className="block h-full bg-accent" style={{ width: `${c.percent}%` }} />
          </span>
          <span>{c.percent}% verified</span>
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
  const [open, setOpen] = useState(depth === 0)
  const hasChildren = node.children.length > 0
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={false}>
      <div className="flex flex-wrap items-center gap-2 py-1" style={{ paddingLeft: depth * 20 }}>
        {hasChildren ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${node.title}`}
            onClick={() => setOpen(!open)}
            className="inline-flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-surface-2"
          >
            <span aria-hidden>{open ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span className="inline-block h-8 w-8" aria-hidden />
        )}
        <span className="font-medium">{node.title}</span>
        <span className="text-xs text-muted">{KIND_LABEL[node.kind] ?? node.kind}</span>
        <span
          className="rounded border border-line px-1.5 text-xs text-muted"
          title={
            node.reviewed
              ? 'Reviewed by the owner'
              : 'Draft: not yet reviewed against the official syllabus'
          }
        >
          {node.reviewed ? 'Reviewed' : 'Draft'}
        </span>
        <Link
          to={`/ca/topic/${encodeURIComponent(node.id)}`}
          className="text-xs text-accent underline underline-offset-4"
          aria-label={`Linked headlines for ${node.title}`}
        >
          Linked headlines
        </Link>
        <button
          type="button"
          className="min-h-8 text-xs text-accent underline underline-offset-4"
          aria-label={`Mind map for ${node.title}`}
          onClick={(event) => onMap(node.id, event.currentTarget)}
        >
          Mind map
        </button>
        <button
          type="button"
          className="min-h-8 text-xs text-accent underline underline-offset-4"
          aria-label={`Review ${node.title}`}
          onClick={(event) => onReview(node.id, event.currentTarget)}
        >
          Review
        </button>
        {node.target_pages ? (
          <span className="text-xs text-muted">Target {node.target_pages} pages</span>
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
  const m = SCREEN_META.syllabus
  const [tree, setTree] = useState<SyllabusNode[] | null>(null)
  const [error, setError] = useState<string | null>(null)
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
      .catch(() => alive && setError('Could not load the syllabus. Is the local service running?'))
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
            {m.label}
          </h1>
          <p className="mt-1 text-muted">{m.description}</p>
        </div>
        {tree && tree.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button aria-pressed={heatmap} onClick={() => setHeatmap(!heatmap)}>
              Heatmap
            </Button>
            <Button onClick={reload} disabled={reloading} aria-label="Reload syllabus files">
              Reload
            </Button>
          </div>
        )}
      </header>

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
          {error}
        </div>
      )}

      {tree && tree.length === 0 && (
        <EmptyState
          title={m.emptyTitle}
          body={m.emptyBody}
          action={
            <Button
              variant="primary"
              onClick={reload}
              disabled={reloading}
              aria-label="Reload syllabus files"
            >
              {m.primaryAction}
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
      {heatmap && tree && tree.length > 0 && !mappedNode && !reviewId && (
        <CheckedSyllabusHeatmap tree={tree} revision={coverageRevision} />
      )}

      {tree && tree.length > 0 && (
        <Card hidden={Boolean(mappedNode || reviewId)}>
          <ul role="tree" aria-label="Syllabus">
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
          <p className="mt-3 text-xs text-muted">
            Draft means the node is not yet verified against the official syllabus. Progress is
            never counted on unreviewed structure alone.
          </p>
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
