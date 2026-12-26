import { useEffect, useRef, useState } from 'react'
import { ownerErrorCopy, useSyllabusText, type OwnerErrorCopy } from '../i18n/screens/syllabus'
import {
  getOwnerBranch,
  setReviewed,
  setTargetPages,
  type OwnerBranch
} from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const MAX_PAGES = 5000
type DoneMessage = {
  key: 'markDone' | 'undoDone' | 'targetSaved' | 'targetRemoved'
  count?: number
}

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
  const tx = useSyllabusText()
  const items = (n: number): string => tx(n === 1 ? 'oneItem' : 'multipleItems', { count: n })
  const heading = useRef<HTMLHeadingElement>(null)
  const [branch, setBranch] = useState<OwnerBranch | null>(null)
  const [whole, setWhole] = useState(false)
  const [pages, setPages] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<OwnerErrorCopy | null>(null)
  const [done, setDone] = useState<DoneMessage | null>(null)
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
      .catch((e) => alive.current && setError(ownerErrorCopy(e)))
    return () => {
      alive.current = false
    }
  }, [nodeId])

  async function run(
    action: (roster: string) => Promise<unknown>,
    message: DoneMessage
  ): Promise<void> {
    if (!branch || busy) return
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      await action(branch.roster_sha256)
      if (alive.current) setDone(message)
    } catch (e) {
      if (alive.current) setError(ownerErrorCopy(e))
    }
    // Success or not, show what is stored now; a stale list must never stay confirmable.
    try {
      const next = await getOwnerBranch(nodeId)
      if (alive.current) show(next)
      await onChanged()
    } catch {
      if (alive.current) {
        setBranch(null)
        setError({ key: 'currentReadError' })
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
      <section aria-label={tx('reviewItem')} className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold">
            {tx('reviewTitle', { title: node?.title ?? tx('loadingTitle') })}
          </h2>
          <Button onClick={onClose}>{tx('mapBack')}</Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {'raw' in error ? error.raw : tx(error.key)}
          </p>
        )}
        <p role="status" className="text-sm">
          {done && tx(done.key, { items: items(done.count ?? 0) })}
        </p>
        {branch && node && (
          <>
            <p className="text-sm text-muted">{tx('reviewRule')}</p>
            {branch.nodes.length > 1 && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={whole}
                  disabled={busy}
                  onChange={(e) => setWhole(e.target.checked)}
                />
                {tx('includeAll', { items: items(branch.nodes.length) })}
              </label>
            )}
            <ul
              aria-label={tx('reviewScope')}
              className="max-h-72 space-y-1 overflow-y-auto rounded border border-line p-3 text-sm"
            >
              {scope.map((n) => (
                <li key={n.id} className="break-words">
                  {n.title}{' '}
                  <span className="text-xs text-muted">
                    {n.kind} · {tx(n.reviewed ? 'shortReviewed' : 'shortNotReviewed')} ·{' '}
                    {tx('kindSource', { source: n.source })}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              {tx('impact', {
                news: branch.impact.current_affairs_approvals,
                refs: branch.impact.source_references,
                schedules: branch.impact.topic_schedules
              })}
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
                    { key: 'markDone', count: toMark.length }
                  )
                }
              >
                {tx('markButton', { items: items(toMark.length) })}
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
                      { key: 'undoDone', count: toUndo.length }
                    )
                  }
                >
                  {tx('undoButton', { items: items(toUndo.length) })}
                </Button>
              )}
            </div>
            <form
              className="flex flex-wrap items-end gap-2 border-t border-line pt-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (validPages)
                  void run((roster) => setTargetPages(nodeId, number, roster), {
                    key: 'targetSaved'
                  })
              }}
            >
              <label className="text-sm">
                {tx('itemTarget')}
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
                {tx('saveTarget')}
              </Button>
              {node.target_pages !== null && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run((roster) => setTargetPages(nodeId, null, roster), {
                      key: 'targetRemoved'
                    })
                  }
                >
                  {tx('removeTarget')}
                </Button>
              )}
              <p className="w-full text-xs text-muted">{tx('targetHint', { max: MAX_PAGES })}</p>
            </form>
          </>
        )}
      </section>
    </Card>
  )
}
