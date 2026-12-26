import { useState } from 'react'
import { ownerErrorCopy, useSyllabusText, type OwnerErrorCopy } from '../i18n/screens/syllabus'
import { forgetLapsedChoice, type OwnerStatus } from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Progress } from '../components/ui/progress'

/** How much is reviewed, and saved choices that stopped applying because the syllabus changed. */
export function OwnerStatusCard({
  status,
  onStatus,
  onReview
}: {
  status: OwnerStatus
  onStatus: (next: OwnerStatus) => void
  onReview?: (nodeId: string, trigger: HTMLButtonElement) => void
}): React.JSX.Element {
  const tx = useSyllabusText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<OwnerErrorCopy | null>(null)

  async function forget(id: string): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      onStatus(await forgetLapsedChoice(id))
    } catch (e) {
      setError(ownerErrorCopy(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <p className="text-sm">
        {tx('ownerReviewedCount', { done: status.reviewed_nodes, total: status.total_nodes })}{' '}
        <span className="text-muted">{tx('reviewBeside')}</span>
      </p>

      {status.sociology_papers.length > 0 && (
        <section aria-label={tx('sociologyReview')} className="mt-4">
          <h2 className="text-sm font-semibold">{tx('sociologyReview')}</h2>
          <p className="mt-1 text-xs text-muted">{tx('sociologyHint')}</p>
          <ul className="mt-2 space-y-3 text-sm">
            {status.sociology_papers.map((paper) => (
              <li key={paper.paper} className="space-y-1 rounded border border-line p-3">
                <p className="break-words font-medium">{paper.title}</p>
                <Progress
                  value={paper.percent_reviewed}
                  label={tx('paperProgress', {
                    done: paper.reviewed_nodes,
                    total: paper.total_nodes
                  })}
                />
                <p className="text-xs text-muted">
                  {tx('subjectsReviewed', {
                    done: paper.subjects_fully_reviewed,
                    total: paper.subjects_total
                  })}
                </p>
                {paper.next_subject ? (
                  <>
                    <p className="text-xs text-muted">
                      {tx('nextSubject', {
                        title: paper.next_subject.title,
                        remaining: paper.next_subject.unreviewed_nodes,
                        total: paper.next_subject.total_nodes
                      })}
                    </p>
                    {onReview && (
                      <Button
                        aria-label={tx('nextSubjectAria', { title: paper.next_subject.title })}
                        onClick={(e) =>
                          paper.next_subject && onReview(paper.next_subject.id, e.currentTarget)
                        }
                      >
                        {tx('nextSubjectButton')}
                      </Button>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted">{tx('noneLeft')}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {status.damaged > 0 && (
        <p className="mt-2 text-sm text-danger">
          {tx(status.damaged === 1 ? 'damagedOne' : 'damagedMany', { count: status.damaged })}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {'raw' in error ? error.raw : tx(error.key)}
        </p>
      )}
      {status.lapsed.length > 0 && (
        <section aria-label={tx('lapsedHeading')} className="mt-3">
          <h2 className="text-sm font-semibold">{tx('lapsedHeading')}</h2>
          <p className="text-xs text-muted">{tx('lapsedHint')}</p>
          <ul className="mt-2 space-y-3 text-sm">
            {status.lapsed.map((c) => (
              <li key={c.id} className="space-y-1 rounded border border-line p-3">
                <p className="break-words">{tx('oldTitle', { title: c.saved_title })}</p>
                <p className="break-words">
                  {tx('newTitle', { title: c.current_title ?? tx('oldGone') })}
                </p>
                <p className="text-xs text-muted">
                  {[
                    c.was_reviewed ? tx('wasReviewed') : null,
                    c.target_pages !== null ? tx('oldTarget', { pages: c.target_pages }) : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <Button
                  disabled={busy}
                  aria-label={tx('removeOldAria', { title: c.saved_title })}
                  onClick={() => void forget(c.id)}
                >
                  {tx('removeOld')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  )
}
