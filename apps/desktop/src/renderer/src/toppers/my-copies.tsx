import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Compare } from './compare'
import { CopyRow } from './copy-row'
import { base, reason, type Status, type TopperCopy } from './shared'

const UNREADABLE = 'Could not load your copies. Try again.'
const fetchSaved = async (): Promise<TopperCopy[]> =>
  (await api<{ items: TopperCopy[] }>('GET', `${base}/saved`)).items

export function MyCopies({ status }: { status: Status }): React.JSX.Element {
  const [copies, setCopies] = useState<TopperCopy[]>()
  const [comparing, setComparing] = useState('')
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState<{ key: string; text: string }>()

  useEffect(() => {
    let alive = true
    fetchSaved().then(
      (items) => alive && setCopies(items),
      () => alive && setProblem({ key: '', text: UNREADABLE })
    )
    return () => {
      alive = false
    }
  }, [])

  async function run(key: string, action: () => Promise<void>): Promise<void> {
    setBusy(key)
    setProblem(undefined)
    try {
      await action()
      setCopies(await fetchSaved())
    } catch (e) {
      setProblem({ key, text: reason(e, 'That did not work. Try again.') })
    } finally {
      setBusy('')
    }
  }

  if (!copies)
    return problem ? <p role="alert">{problem.text}</p> : <p role="status">Loading your copies…</p>
  if (!copies.length)
    return (
      <p className="text-sm">
        Nothing saved yet. Open a topper, then press Save to my copies on the ones you want.
      </p>
    )
  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        To compare a copy with your answer, download its PDF from the publisher in your browser, for
        your own study, then add that file here. The app keeps it under the topper&apos;s name, rank
        and year.
      </p>
      <ul>
        {copies.map((copy) => (
          <CopyRow
            key={copy.key}
            copy={copy}
            linksChecked={status.links_checked}
            below={
              <>
                {problem && problem.key === copy.key && (
                  <p role="alert" className="text-sm">
                    {problem.text}
                  </p>
                )}
                {comparing === copy.key && copy.document_id != null && <Compare copy={copy} />}
              </>
            }
          >
            {copy.document_id == null ? (
              <Button
                disabled={!!busy}
                aria-label={`Add the PDF I downloaded: ${copy.label}`}
                onClick={() =>
                  void run(copy.key, async () => {
                    const path = await window.jarvis.pickPdf()
                    if (path) await api('POST', `${base}/saved/${copy.key}/pdf`, { path })
                  })
                }
              >
                {busy === copy.key ? 'Adding…' : 'Add the PDF I downloaded'}
              </Button>
            ) : (
              <Button
                aria-expanded={comparing === copy.key}
                aria-label={`Compare with my answer: ${copy.label}`}
                onClick={() => setComparing(comparing === copy.key ? '' : copy.key)}
              >
                {comparing === copy.key ? 'Close comparison' : 'Compare with my answer'}
              </Button>
            )}
            <Button
              variant="ghost"
              className="px-0"
              disabled={!!busy}
              aria-label={`Remove from my copies: ${copy.label}`}
              onClick={() => void run(copy.key, () => api('DELETE', `${base}/saved/${copy.key}`))}
            >
              Remove
            </Button>
          </CopyRow>
        ))}
      </ul>
    </div>
  )
}
