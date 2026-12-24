import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import type { SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'

export function SyllabusMindMap({
  node,
  ancestors,
  onNavigate,
  onClose
}: {
  node: SyllabusNode
  ancestors: SyllabusNode[]
  onNavigate: (id: string) => void
  onClose: () => void
}): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()

  useEffect(() => {
    heading.current?.focus()
  }, [node.id])

  return (
    <section
      aria-label="Syllabus mind map"
      className="rounded-card border border-line bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="font-medium">Syllabus mind map</p>
        <Button onClick={onClose}>Back to syllabus tree</Button>
      </div>
      {ancestors.length > 0 && (
        <nav aria-label="Syllabus branch" className="mt-3">
          <ol className="flex flex-wrap gap-x-2 gap-y-1">
            {ancestors.map((ancestor) => (
              <li key={ancestor.id} className="flex items-center gap-2">
                <button
                  type="button"
                  className="min-h-8 text-sm text-accent underline underline-offset-4"
                  onClick={() => onNavigate(ancestor.id)}
                >
                  {ancestor.title}
                </button>
                <span aria-hidden className="text-muted">
                  /
                </span>
              </li>
            ))}
            <li aria-current="location" className="self-center text-sm text-muted">
              {node.title}
            </li>
          </ol>
        </nav>
      )}
      <article aria-labelledby={titleId} className="mt-4 border-l-2 border-accent bg-surface-2 p-4">
        <h2 id={titleId} ref={heading} tabIndex={-1} className="break-words text-xl font-semibold">
          {node.title}
        </h2>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted">{node.reviewed ? 'Reviewed' : 'Draft'}</span>
          <Link
            to={`/ca/topic/${encodeURIComponent(node.id)}`}
            className="text-accent underline underline-offset-4"
          >
            Linked headlines
          </Link>
        </div>
      </article>
      {node.children.length > 0 ? (
        <ul aria-label="Child topics" className="ml-5 border-l border-line pb-1">
          {node.children.map((child) => (
            <li key={child.id} className="flex items-center">
              <span aria-hidden className="h-px w-4 shrink-0 bg-line" />
              <button
                type="button"
                onClick={() => onNavigate(child.id)}
                className="my-1 min-h-11 w-full rounded border border-line px-3 py-2 text-left font-medium break-words hover:bg-surface-2"
              >
                {child.title}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted">No child topics in this branch.</p>
      )}
      <p className="mt-4 text-xs text-muted">
        Branches follow your local syllabus structure, not verified learning or mastery.
      </p>
    </section>
  )
}
