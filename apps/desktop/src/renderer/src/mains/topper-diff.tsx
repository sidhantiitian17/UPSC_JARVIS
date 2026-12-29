import { useState } from 'react'
import { api, type TopperCopy, type TopperDiff, type TopperOcrSuggestion } from '../api/client'
import { Button } from '../components/ui/button'
import type { Attempt } from './attempt-forms'

const MAX_BYTES = 8 * 1024 * 1024

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/** M7.9: rights-gated, local-only topper/reference copy library + paragraph/word diff. */
export function TopperDiff({
  attempt
}: {
  attempt: Pick<Attempt, 'id' | 'revision' | 'status'>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [copies, setCopies] = useState<TopperCopy[]>([])
  const [attested, setAttested] = useState(false)
  const [notPaywalled, setNotPaywalled] = useState(false)
  const [declaration, setDeclaration] = useState<'own' | 'authorized_private'>('own')
  const [transcript, setTranscript] = useState('')
  const [diff, setDiff] = useState<TopperDiff | null>(null)
  const [annotation, setAnnotation] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [ocrCopyId, setOcrCopyId] = useState<number | null>(null)
  const [ocrText, setOcrText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function refresh(): Promise<void> {
    const body = await api<{ copies: TopperCopy[] }>(
      'GET',
      `/mains/topper-copies?attempt_id=${attempt.id}`
    )
    setCopies(body.copies)
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      setError(
        'That did not work. Check the file, rights attestation and saved answer, then retry.'
      )
    } finally {
      setBusy(false)
    }
  }

  async function upload(file: File): Promise<void> {
    if (!attested || !notPaywalled) return
    if (file.size === 0 || file.size > MAX_BYTES) {
      setError('Choose a PDF, PNG or JPEG of 8 MB or less.')
      return
    }
    await run(async () => {
      const copy = await api<TopperCopy>('POST', '/mains/topper-copies', {
        title: file.name,
        content_base64: toBase64(await file.arrayBuffer()),
        rights_attested: true,
        source_declaration: declaration,
        not_paywalled_or_scraped: true,
        reference_text: transcript.trim() ? transcript : null
      })
      setSelected(copy.id)
      setAnnotation(copy.annotation ?? '')
      await refresh()
    })
  }

  return (
    <section aria-label="Topper diff" className="mt-4 border-t border-line pt-3">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        onClick={() => {
          if (!open) refresh().catch(() => setError('Could not load your local copy library.'))
          setOpen(!open)
        }}
      >
        {open ? 'Close topper diff' : 'Topper diff (my local copies)'}
      </Button>
      {open && (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-muted">
            Copies you upload stay only in this device&apos;s local library. They are never shared
            or uploaded anywhere, and the app does not verify topper status. No score is produced.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={attested}
              onChange={(e) => setAttested(e.target.checked)}
            />
            I attest I have the rights to use this copy for my private study.
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={notPaywalled}
              onChange={(e) => setNotPaywalled(e.target.checked)}
            />
            This is not a paywalled or scraped copy.
          </label>
          <label className="block text-sm">
            Source
            <select
              className="mt-1 block rounded-lg border border-line bg-surface-2 p-2"
              value={declaration}
              onChange={(e) => setDeclaration(e.target.value as typeof declaration)}
            >
              <option value="own">My own copy</option>
              <option value="authorized_private">Authorized for my private use</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            Upload PDF or image copy
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              disabled={!attested || !notPaywalled || busy}
              className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm disabled:opacity-50"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void upload(file)
              }}
            />
          </label>
          <label className="block text-sm">
            Your transcript (optional; an uploaded copy can also be read with local OCR below)
            <textarea
              rows={3}
              maxLength={16000}
              className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          <ul className="space-y-2">
            {copies.map((copy) => (
              <li key={copy.id} className="rounded-lg border border-line p-2 text-sm">
                <span className="font-medium">{copy.title}</span> · {copy.kind} ·{' '}
                {copy.has_reference_text ? 'diffable text saved' : 'no diffable text yet'}
                <span className="mt-1 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setSelected(copy.id)
                        setAnnotation(copy.annotation ?? '')
                        setDiff(
                          await api<TopperDiff>('POST', `/mains/topper-copies/${copy.id}/diff`, {
                            attempt_id: attempt.id
                          })
                        )
                      })
                    }
                  >
                    Compare paragraphs &amp; words
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const suggestion = await api<TopperOcrSuggestion>(
                          'POST',
                          `/mains/topper-copies/${copy.id}/ocr-preview`
                        )
                        setSelected(copy.id)
                        // The note box and the diff must belong to the copy now selected.
                        setAnnotation(copy.annotation ?? '')
                        setDiff(null)
                        setOcrCopyId(copy.id)
                        setOcrText(suggestion.text)
                      })
                    }
                  >
                    Read this copy with local OCR
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api('DELETE', `/mains/topper-copies/${copy.id}`)
                        if (selected === copy.id) setDiff(null)
                        await refresh()
                      })
                    }
                  >
                    Delete local copy
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {ocrCopyId !== null && (
            <div className="space-y-2">
              <p className="text-sm text-muted">
                Local OCR machine suggestion, correct before saving. Nothing is saved until you
                press Save corrected text.
              </p>
              <label className="block text-sm">
                Corrected reference text
                <textarea
                  rows={6}
                  maxLength={16000}
                  className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm"
                  value={ocrText}
                  onChange={(e) => setOcrText(e.target.value)}
                />
              </label>
              <Button
                type="button"
                variant="primary"
                disabled={busy || !ocrText.trim()}
                onClick={() =>
                  void run(async () => {
                    await api('PUT', `/mains/topper-copies/${ocrCopyId}/reference-text`, {
                      reference_text: ocrText,
                      confirm: true
                    })
                    setOcrCopyId(null)
                    setOcrText('')
                    await refresh()
                  })
                }
              >
                Save corrected text
              </Button>
            </div>
          )}
          {diff && (
            <div className="space-y-2">
              <p className="text-xs text-muted">{diff.note}</p>
              <p className="text-sm">
                {diff.counts.mine_paragraphs} vs {diff.counts.reference_paragraphs} paragraphs ·{' '}
                {diff.counts.mine_words} vs {diff.counts.reference_words} words ·{' '}
                {diff.counts.reference_only_words} reference-only words
              </p>
              <p className="text-xs text-muted">
                Legend:{' '}
                <ins className="bg-emerald-200 px-0.5 font-semibold text-emerald-950 no-underline dark:bg-emerald-800 dark:text-emerald-50">
                  added in the reference
                </ins>{' '}
                <del className="bg-red-200 px-0.5 text-red-950 dark:bg-red-900 dark:text-red-50">
                  only in yours
                </del>{' '}
                <mark className="bg-amber-300 px-0.5 text-amber-950 dark:bg-amber-600 dark:text-amber-50">
                  changed wording
                </mark>
              </p>
              {diff.paragraphs.map((p, i) => (
                <article key={i} className="border-t border-line pt-2 text-sm">
                  <h4 className="font-semibold">{p.status.replace('_', ' ')}</h4>
                  <p className="whitespace-pre-wrap">
                    {p.word_ops.map((op, j) =>
                      op.op === 'equal' ? (
                        <span key={j}>{op.text} </span>
                      ) : op.op === 'insert' ? (
                        <ins
                          key={j}
                          className="bg-emerald-200 px-0.5 font-semibold text-emerald-950 no-underline dark:bg-emerald-800 dark:text-emerald-50"
                        >
                          {op.text}{' '}
                        </ins>
                      ) : op.op === 'delete' ? (
                        <del
                          key={j}
                          className="bg-red-200 px-0.5 text-red-950 dark:bg-red-900 dark:text-red-50"
                        >
                          {op.text}{' '}
                        </del>
                      ) : (
                        <mark
                          key={j}
                          className="bg-amber-300 px-0.5 text-amber-950 dark:bg-amber-600 dark:text-amber-50"
                        >
                          {op.text}{' '}
                        </mark>
                      )
                    )}
                  </p>
                </article>
              ))}
              <label className="block text-sm">
                Saved private annotation
                <textarea
                  rows={2}
                  maxLength={2000}
                  className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm"
                  value={annotation}
                  onChange={(e) => setAnnotation(e.target.value)}
                />
              </label>
              <Button
                type="button"
                variant="primary"
                disabled={busy || selected === null || !annotation.trim()}
                onClick={() =>
                  void run(async () => {
                    await api('PUT', `/mains/topper-copies/${selected}/annotation`, {
                      attempt_id: attempt.id,
                      annotation
                    })
                    await refresh()
                  })
                }
              >
                Save annotation
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
