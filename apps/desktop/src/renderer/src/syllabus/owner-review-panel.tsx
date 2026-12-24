import { useEffect, useRef, useState } from 'react'
import {
  getOwnerBranch,
  ownerError,
  setReviewed,
  setTargetPages,
  type OwnerBranch
} from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const MAX_PAGES = 5000
const items = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`

/** The owner reads the exact wording here, then decides. Nothing is preselected beyond the one item. */
export function OwnerReviewPanel({
  nodeId,
  onChanged,
  onClose
}: {
  nodeId: string
  onChanged: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null)
  const [branch, setBranch] = useState<OwnerBranch | null>(null)
  const [whole, setWhole] = useState(false)
  const [pages, setPages] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const alive = useRef(true)

  function show(next: OwnerBranch): void {
    setBranch(next)
    setPages(next.nodes[0].target_pages?.toString() ?? '')
  }

  useEffect(() => {
    alive.current = true
    heading.current?.focus()
    getOwnerBranch(nodeId)
      .then((next) => alive.current && show(next))
      .catch((e) => alive.current && setError(ownerError(e)))
    return () => {
      alive.current = false
    }
  }, [nodeId])

  async function run(action: (roster: string) => Promise<unknown>, message: string): Promise<void> {
    if (!branch || busy) return
    setBusy(true)
    setError('')
    setDone('')
    try {
      await action(branch.roster_sha256)
      if (alive.current) setDone(message)
    } catch (e) {
      if (alive.current) setError(ownerError(e))
    }
    // Success or not, show what is stored now; a stale list must never stay confirmable.
    try {
      const next = await getOwnerBranch(nodeId)
      if (alive.current) show(next)
      await onChanged()
    } catch {
      if (alive.current) {
        setBranch(null)
        setError('Could not read the current state. Close this and open it again.')
      }
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const node = branch?.nodes[0]
  const scope = branch ? (whole ? branch.nodes : branch.nodes.slice(0, 1)) : []
  const toMark = scope.filter((n) => !n.reviewed)
  const toUndo = scope.filter((n) => n.reviewed)
  const number = Number(pages)
  const validPages = /^\d+$/.test(pages) && number >= 1 && number <= MAX_PAGES

  return (
    <Card>
      <section aria-label="Review syllabus item" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold">
            Review: {node?.title ?? 'loading'}
          </h2>
          <Button onClick={onClose}>Back to syllabus tree</Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <p role="status" className="text-sm">
          {done}
        </p>
        {branch && node && (
          <>
            <p className="text-sm text-muted">
              Compare the wording with the official UPSC syllabus first. Reviewed means you checked
              it. The app never marks anything by itself.
            </p>
            {branch.nodes.length > 1 && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={whole}
                  disabled={busy}
                  onChange={(e) => setWhole(e.target.checked)}
                />
                Include everything under it ({items(branch.nodes.length)} in total)
              </label>
            )}
            <ul
              aria-label="Items this applies to"
              className="max-h-72 space-y-1 overflow-y-auto rounded border border-line p-3 text-sm"
            >
              {scope.map((n) => (
                <li key={n.id} className="break-words">
                  {n.title}{' '}
                  <span className="text-xs text-muted">
                    {n.kind} · {n.reviewed ? 'reviewed' : 'not reviewed'} · source: {n.source}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              Any change here asks you to confirm these saved records again:{' '}
              {branch.impact.current_affairs_approvals} news approvals,{' '}
              {branch.impact.source_references} source references and{' '}
              {branch.impact.topic_schedules} topic schedules.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy || toMark.length === 0}
                onClick={() =>
                  void run(
                    (roster) =>
                      setReviewed(
                        toMark.map((n) => n.id),
                        true,
                        roster
                      ),
                    `${items(toMark.length)} marked as reviewed.`
                  )
                }
              >
                Mark {items(toMark.length)} as reviewed
              </Button>
              {toUndo.length > 0 && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(
                      (roster) =>
                        setReviewed(
                          toUndo.map((n) => n.id),
                          false,
                          roster
                        ),
                      `Review undone for ${items(toUndo.length)}.`
                    )
                  }
                >
                  Undo review of {items(toUndo.length)}
                </Button>
              )}
            </div>
            <form
              className="flex flex-wrap items-end gap-2 border-t border-line pt-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (validPages)
                  void run((roster) => setTargetPages(nodeId, number, roster), 'Page target saved.')
              }}
            >
              <label className="text-sm">
                Target pages for this item
                <input
                  type="number"
                  min={1}
                  max={MAX_PAGES}
                  step={1}
                  value={pages}
                  disabled={busy}
                  onChange={(e) => setPages(e.target.value)}
                  className="mt-1 block w-36 rounded border border-line bg-surface-2 p-2"
                />
              </label>
              <Button type="submit" disabled={busy || !validPages || number === node.target_pages}>
                Save target
              </Button>
              {node.target_pages !== null && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      (roster) => setTargetPages(nodeId, null, roster),
                      'Page target removed.'
                    )
                  }
                >
                  Remove target
                </Button>
              )}
              <p className="w-full text-xs text-muted">
                A target covers this item and everything under it that has no target of its own. 1
                to {MAX_PAGES} pages.
              </p>
            </form>
          </>
        )}
      </section>
    </Card>
  )
}
