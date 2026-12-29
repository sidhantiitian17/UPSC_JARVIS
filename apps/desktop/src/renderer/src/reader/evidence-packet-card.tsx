import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useReaderToolsText } from '../i18n/screens/reader-tools'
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
  const text = useReaderToolsText()
  const [chosen, setChosen] = useState<number[]>([])
  const [question, setQuestion] = useState('')
  const [packet, setPacket] = useState<EvidencePacket | null>(null)
  const [consent, setConsent] = useState(false)
  const [status, setStatus] = useState<
    'evidenceVerifyFailed' | 'evidenceReviewed' | 'evidenceStale' | null
  >(null)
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
    setStatus(null)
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
    setStatus(null)
    try {
      const next = await api<EvidencePacket>('POST', BASE + '/preview', body)
      if (current !== generation.current) return
      if (!matches(next)) throw new Error('Packet mismatch')
      setPacket(next)
    } catch {
      if (current === generation.current) setStatus('evidenceVerifyFailed')
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  const review = async (): Promise<void> => {
    if (!packet || !consent || busy || !matches(packet)) return
    const current = ++generation.current
    setBusy(true)
    setStatus(null)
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
      setStatus('evidenceReviewed')
      setConsent(false)
    } catch {
      if (current !== generation.current) return
      setConsent(false)
      setPacket(null)
      setStatus('evidenceStale')
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  return (
    <section
      className="mt-3 flex flex-col gap-3 rounded-lg border border-line p-3"
      aria-label={text('evidenceLabel')}
    >
      <h3 className="font-semibold">{text('evidenceHeading')}</h3>
      <p className="text-sm text-muted">{text('evidenceIntro')}</p>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{text('selectExcerpts')}</legend>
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
            {text('evidenceLocation', {
              title,
              page: passage.page,
              paragraph: passage.ordinal + 1
            })}
          </label>
        ))}
      </fieldset>
      <label className="text-sm">
        {text('evidenceQuestion')}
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
        {text('evidencePreview')}
      </Button>
      {packet && (
        <>
          <label className="text-sm">
            {text('evidenceProposed')}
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
            {text('evidenceConfirm')}
          </label>
          <Button disabled={!consent || busy} onClick={() => void review()}>
            {text('evidenceReview')}
          </Button>
        </>
      )}
      {status && (
        <p role="status" className="text-sm">
          {text(status)}
        </p>
      )}
    </section>
  )
}
