import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

type Card = {
  card_id: number
  question_id: number
  revision: string
  selection_digest: string
  stem: string
  options: string[]
  due: string
  page: number
  answered_index: number | null
  tier?: number
}
type Inventory = { scored_count: number; requested: number; cards: Card[] }
type Reveal = {
  answer_receipt: string
  chosen_index: number
  answer_index: number
  correct: boolean
  explanation: string
  source_quote: string
}

export function DueSupplementsPanel({
  sessionId,
  slot,
  slots
}: {
  sessionId: number
  slot?: number
  slots?: number
}): React.JSX.Element {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [card, setCard] = useState<Card | null>(null)
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const nonce = useRef(0)
  useEffect(
    () => () => {
      nonce.current += 1
    },
    []
  )
  const path = `/sessions/${sessionId}/gate/supplements`
  async function run(fn: (request: number) => Promise<void>): Promise<void> {
    const request = ++nonce.current
    setBusy(true)
    setMessage('')
    try {
      await fn(request)
    } catch {
      if (request === nonce.current) {
        setCard(null)
        setReveal(null)
        setInventory(null)
        setMessage('Due review or exact source changed. Reload optional reviews.')
      }
    } finally {
      if (request === nonce.current) setBusy(false)
    }
  }
  function load(): void {
    setReveal(null)
    setCard(null)
    setInventory(null)
    void run(async (request) => {
      const result = await api<Inventory>('GET', path)
      if (request !== nonce.current) return
      if (
        !Number.isSafeInteger(result.scored_count) ||
        result.scored_count < 0 ||
        !Number.isSafeInteger(result.requested) ||
        result.requested < 0 ||
        result.requested > 9 ||
        !Array.isArray(result.cards) ||
        result.cards.length > result.requested ||
        result.cards.some(
          (c) =>
            !Number.isSafeInteger(c.card_id) ||
            c.card_id < 1 ||
            !/^[0-9a-f]{64}$/.test(c.revision) ||
            !/^[0-9a-f]{64}$/.test(c.selection_digest) ||
            !Array.isArray(c.options) ||
            c.options.length !== 4 ||
            c.options.some((o) => typeof o !== 'string') ||
            (c.tier !== undefined && c.tier !== 1 && c.tier !== 2)
        )
      )
        throw new Error('Invalid due review inventory')
      setInventory(result)
    })
  }
  const autoLoaded = useRef(false)
  useEffect(() => {
    if (slot !== undefined && !autoLoaded.current) {
      autoLoaded.current = true
      load()
    }
    // load is stable enough for one mount; the slot key remounts per slot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot])
  function answer(choice: number, resume = false): void {
    if (!card) return
    const selected = card
    void run(async (request) => {
      const result = await api<Reveal>('POST', path + '/answer', {
        card_id: selected.card_id,
        revision: selected.revision,
        selection_digest: selected.selection_digest,
        chosen_index: choice,
        resume
      })
      if (request !== nonce.current) return
      if (
        result.chosen_index !== choice ||
        !Number.isSafeInteger(result.answer_index) ||
        result.answer_index < 0 ||
        result.answer_index > 3 ||
        result.correct !== (result.answer_index === choice) ||
        !/^[0-9a-f]{64}$/.test(result.answer_receipt)
      )
        throw new Error('Invalid review answer')
      setReveal(result)
    })
  }
  function rate(rating: number): void {
    if (!card || !reveal) return
    const selected = card
    void run(async (request) => {
      const result = await api<{ card_id: number }>('POST', path + '/rate', {
        card_id: selected.card_id,
        revision: selected.revision,
        selection_digest: selected.selection_digest,
        rating,
        answer_receipt: reveal.answer_receipt,
        confirmed: true
      })
      if (request !== nonce.current) return
      if (result.card_id !== selected.card_id) throw new Error('Wrong scheduled card')
      setCard(null)
      setReveal(null)
      setInventory(null)
      setMessage('Ordinary FSRS review saved. Gate result and XP remain unchanged.')
    })
  }
  function discard(): void {
    nonce.current += 1
    setBusy(false)
    setInventory(null)
    setCard(null)
    setReveal(null)
    setMessage('')
  }
  return (
    <section
      aria-label="Optional due review supplement"
      data-gate-supplement
      className="rounded-card border border-line p-3 text-sm"
    >
      <h3 className="font-semibold">
        {slot !== undefined
          ? `Interleaved due review · slot ${slot} of ${slots ?? slot}`
          : 'Optional related due reviews'}
      </h3>
      <p className="text-xs text-muted">
        Separate FSRS review from earlier, exact source-checked reading: exact syllabus tag first,
        same-subject cards only fill a shortage. Optional and not scored — no gate score or XP.
        Continue the gate whenever you prefer.
      </p>
      {!card && !busy && !inventory && <Button onClick={load}>Check related due reviews</Button>}
      {(inventory || card || busy) && <Button onClick={discard}>Close optional review</Button>}
      {inventory && (
        <p>
          {inventory.scored_count} current-source gate questions · {inventory.cards.length} of up to{' '}
          {inventory.requested} due reviews available.{' '}
          {inventory.cards.length < inventory.requested
            ? 'Shortage: only eligible current sources are shown.'
            : ''}
        </p>
      )}
      {inventory &&
        !card &&
        inventory.cards.map((c) => (
          <Button
            key={c.card_id}
            disabled={busy}
            onClick={() => {
              setCard(c)
              setReveal(null)
            }}
          >
            {c.tier === 2 ? 'Same-subject due card (fill)' : 'Related due card'} · source page{' '}
            {c.page}
          </Button>
        ))}
      {card && (
        <div className="mt-2 space-y-2">
          <p>{card.stem}</p>
          {!reveal &&
            (card.answered_index == null ? (
              card.options.map((option, i) => (
                <Button key={i} disabled={busy} onClick={() => answer(i)}>
                  {option}
                </Button>
              ))
            ) : (
              <Button disabled={busy} onClick={() => answer(card.answered_index!, true)}>
                Resume saved first answer
              </Button>
            ))}
          {reveal && (
            <>
              <p>
                {reveal.correct ? 'Correct' : 'Incorrect'} · correct answer:{' '}
                {card.options[reveal.answer_index]}
              </p>
              <p>{reveal.explanation}</p>
              {reveal.source_quote && <blockquote>{reveal.source_quote}</blockquote>}
              <p>Choose an ordinary FSRS rating. This does not change your scored gate.</p>
              {(reveal.correct ? [1, 2, 3, 4] : [1]).map((r) => (
                <Button key={r} disabled={busy} onClick={() => rate(r)}>
                  Rate {['Again', 'Hard', 'Good', 'Easy'][r - 1]} in review
                </Button>
              ))}
            </>
          )}
        </div>
      )}
      {busy && <p role="status">Checking local review…</p>}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
