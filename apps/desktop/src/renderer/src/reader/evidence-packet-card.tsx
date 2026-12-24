import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import type { CheckedPassage } from './checked-source'

const BASE = '/library/compare/evidence'
type Candidate = { title: string; passage: CheckedPassage }
type EvidencePacket = {
  provider: 'antigravity'
  disposition: 'preview-only'
  packet_digest: string
  model_input: { question: string; excerpts: { id: string; quote: string }[] }
  citations: CheckedPassage[]
}

export function EvidencePacketCard({ candidates }: { candidates: Candidate[] }): React.JSX.Element {
  const [chosen, setChosen] = useState<number[]>([])
  const [question, setQuestion] = useState('')
  const [packet, setPacket] = useState<EvidencePacket | null>(null)
  const [consent, setConsent] = useState(false)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const reset = (): void => {
    generation.current++
    setPacket(null)
    setConsent(false)
    setStatus('')
    setBusy(false)
  }
  const selected = chosen.flatMap((id) =>
    candidates.filter(({ passage }) => passage.document_id === id)
  )
  const body = {
    question: question.trim(),
    sources: selected.map(({ passage }) => ({
      document_id: passage.document_id,
      chunk_id: passage.chunk_id,
      source_digest: passage.source_digest
    }))
  }
  const matches = (next: EvidencePacket): boolean =>
    next.provider === 'antigravity' &&
    next.disposition === 'preview-only' &&
    /^[a-f0-9]{64}$/.test(next.packet_digest) &&
    next.model_input.question === body.question &&
    next.model_input.excerpts.length === selected.length &&
    next.citations.length === selected.length &&
    next.citations.every(
      (p, i) =>
        p.document_id === selected[i].passage.document_id &&
        p.chunk_id === selected[i].passage.chunk_id &&
        p.source_digest === selected[i].passage.source_digest &&
        p.book_sha256 === selected[i].passage.book_sha256 &&
        p.page === selected[i].passage.page &&
        p.ordinal === selected[i].passage.ordinal &&
        p.char_start === selected[i].passage.char_start &&
        p.char_end === selected[i].passage.char_end &&
        p.quote === selected[i].passage.quote &&
        next.model_input.excerpts[i].id === `Q${i + 1}` &&
        next.model_input.excerpts[i].quote === p.quote
    )

  const prepare = async (): Promise<void> => {
    if (selected.length < 2 || !body.question || busy) return
    const current = ++generation.current
    setBusy(true)
    setConsent(false)
    setPacket(null)
    setStatus('')
    try {
      const next = await api<EvidencePacket>('POST', BASE + '/preview', body)
      if (current !== generation.current) return
      if (!matches(next)) throw new Error('Packet mismatch')
      setPacket(next)
    } catch {
      if (current === generation.current) setStatus('Could not verify the exact selected evidence.')
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  const review = async (): Promise<void> => {
    if (!packet || !consent || busy || !matches(packet)) return
    const current = ++generation.current
    setBusy(true)
    setStatus('')
    try {
      const receipt = await api<{ disposition: string; packet: EvidencePacket }>(
        'POST',
        BASE + '/authorize',
        { ...body, packet_digest: packet.packet_digest, confirmed: true }
      )
      if (current !== generation.current) return
      if (
        receipt.disposition !== 'ready-for-review-not-sent' ||
        receipt.packet.packet_digest !== packet.packet_digest ||
        !matches(receipt.packet)
      )
        throw new Error('Receipt mismatch')
      setStatus('Exact packet reviewed locally. Not sent. Antigravity execution is not enabled.')
      setConsent(false)
    } catch {
      if (current !== generation.current) return
      setConsent(false)
      setPacket(null)
      setStatus('The evidence or request is no longer verified. Make a new preview.')
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  return (
    <section
      className="mt-3 flex flex-col gap-3 rounded-lg border border-line p-3"
      aria-label="Antigravity evidence packet review"
    >
      <h3 className="font-semibold">Prepare Antigravity source excerpts</h3>
      <p className="text-sm text-muted">
        Choose exactly which verified passages may be considered. This local preview does not send
        anything to Antigravity. A future connected worker would be restricted to ordering these
        quote IDs, not inventing an answer.
      </p>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">Select exact excerpts</legend>
        {candidates.map(({ title, passage }) => (
          <label className="text-sm" key={passage.document_id}>
            <input
              type="checkbox"
              checked={chosen.includes(passage.document_id)}
              onChange={(event) => {
                reset()
                setChosen((previous) =>
                  event.target.checked
                    ? [...previous, passage.document_id]
                    : previous.filter((id) => id !== passage.document_id)
                )
              }}
            />{' '}
            {title} · page {passage.page}, paragraph {passage.ordinal + 1}
          </label>
        ))}
      </fieldset>
      <label className="text-sm">
        Question for these excerpts
        <input
          className="block w-full rounded-lg border border-line bg-surface p-2"
          value={question}
          maxLength={300}
          onChange={(event) => {
            reset()
            setQuestion(event.target.value)
          }}
        />
      </label>
      <Button
        onClick={() => void prepare()}
        disabled={selected.length < 2 || !body.question || busy}
      >
        Preview exact evidence packet
      </Button>
      {packet && (
        <>
          <label className="text-sm">
            Exact proposed input (not sent)
            <textarea
              className="block w-full rounded-lg border border-line bg-surface p-2 font-mono text-xs"
              readOnly
              rows={8}
              value={JSON.stringify(packet.model_input, null, 2)}
            />
          </label>
          <label className="text-sm">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              disabled={busy}
            />{' '}
            I reviewed these exact excerpts and question for a proposed Antigravity request. No
            transfer occurs now; a future dispatch requires fresh approval.
          </label>
          <Button disabled={!consent || busy} onClick={() => void review()}>
            Confirm packet review (not sent)
          </Button>
        </>
      )}
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
    </section>
  )
}
