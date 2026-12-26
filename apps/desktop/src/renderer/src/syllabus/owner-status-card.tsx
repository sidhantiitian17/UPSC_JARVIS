import { useState } from 'react'
import { forgetLapsedChoice, ownerError, type OwnerStatus } from '../api/syllabus-owner'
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function forget(id: string): Promise<void> {
    setBusy(true)
    setError('')
    try {
      onStatus(await forgetLapsedChoice(id))
    } catch (e) {
      setError(ownerError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <p className="text-sm">
        You have reviewed {status.reviewed_nodes} of {status.total_nodes} items.{' '}
        <span className="text-muted">
          Use “Review” beside an item to check it or set its pages.
        </span>
      </p>

      {status.sociology_papers.length > 0 && (
        <section aria-label="Sociology review progress" className="mt-4">
          <h2 className="text-sm font-semibold">Sociology review progress</h2>
          <p className="mt-1 text-xs text-muted">
            Counted from items you marked reviewed yourself; nothing is marked for you. Review one
            subject at a time: a chunk is that subject and everything under it.
          </p>
          <ul className="mt-2 space-y-3 text-sm">
            {status.sociology_papers.map((paper) => (
              <li key={paper.paper} className="space-y-1 rounded border border-line p-3">
                <p className="break-words font-medium">{paper.title}</p>
                <Progress
                  value={paper.percent_reviewed}
                  label={`${paper.reviewed_nodes} of ${paper.total_nodes} reviewed`}
                />
                <p className="text-xs text-muted">
                  {paper.subjects_fully_reviewed} of {paper.subjects_total} subjects fully reviewed
                </p>
                {paper.next_subject ? (
                  <>
                    <p className="text-xs text-muted">
                      Next subject: {paper.next_subject.title} —{' '}
                      {paper.next_subject.unreviewed_nodes} of {paper.next_subject.total_nodes}{' '}
                      items still to review.
                    </p>
                    {onReview && (
                      <Button
                        aria-label={`Review next subject: ${paper.next_subject.title}`}
                        onClick={(e) =>
                          paper.next_subject && onReview(paper.next_subject.id, e.currentTarget)
                        }
                      >
                        Review next subject
                      </Button>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted">No subject chunk left in this paper.</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {status.damaged > 0 && (
        <p className="mt-2 text-sm text-danger">
          {status.damaged} saved {status.damaged === 1 ? 'choice' : 'choices'} could not be read and{' '}
          {status.damaged === 1 ? 'is' : 'are'} not used.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {status.lapsed.length > 0 && (
        <section aria-label="Choices that no longer apply" className="mt-3">
          <h2 className="text-sm font-semibold">Choices that no longer apply</h2>
          <p className="text-xs text-muted">The wording changed, so please review these again.</p>
          <ul className="mt-2 space-y-3 text-sm">
            {status.lapsed.map((c) => (
              <li key={c.id} className="space-y-1 rounded border border-line p-3">
                <p className="break-words">Before: {c.saved_title}</p>
                <p className="break-words">
                  Now: {c.current_title ?? 'no longer in the active syllabus'}
                </p>
                <p className="text-xs text-muted">
                  {[
                    c.was_reviewed ? 'was reviewed' : null,
                    c.target_pages !== null ? `target was ${c.target_pages} pages` : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <Button
                  disabled={busy}
                  aria-label={`Remove the old choice for ${c.saved_title}`}
                  onClick={() => void forget(c.id)}
                >
                  Remove old choice
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  )
}
