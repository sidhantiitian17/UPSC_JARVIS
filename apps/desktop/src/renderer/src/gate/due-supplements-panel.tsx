import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { GATE_SUPPLEMENT_MESSAGES, type GateSupplementKey } from '../i18n/screens/gate-supplements'
import { screenText } from '../i18n/screens/types'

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
  const { locale } = useLocale()
  const t = (key: GateSupplementKey, vars?: Record<string, string | number>): string =>
    screenText(GATE_SUPPLEMENT_MESSAGES, locale, key, vars)
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [card, setCard] = useState<Card | null>(null)
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<'dueSaved' | 'dueChanged' | null>(null)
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
    setMessage(null)
    try {
      await fn(request)
    } catch {
      if (request === nonce.current) {
        setCard(null)
        setReveal(null)
        setInventory(null)
        setMessage('dueChanged')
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
      setMessage('dueSaved')
    })
  }
  function discard(): void {
    nonce.current += 1
    setBusy(false)
    setInventory(null)
    setCard(null)
    setReveal(null)
    setMessage(null)
  }
  return (
    <section
      aria-label={t('dueAria')}
      data-gate-supplement
      className="rounded-card border border-line p-3 text-sm"
    >
      <h3 className="font-semibold">
        {slot !== undefined ? t('dueSlot', { slot, slots: slots ?? slot }) : t('dueHeading')}
      </h3>
      <p className="text-xs text-muted">{t('dueExplanation')}</p>
      {!card && !busy && !inventory && <Button onClick={load}>{t('dueCheck')}</Button>}
      {(inventory || card || busy) && <Button onClick={discard}>{t('dueClose')}</Button>}
      {inventory && (
        <p>
          {t('dueInventory', {
            scored: inventory.scored_count,
            available: inventory.cards.length,
            requested: inventory.requested
          })}{' '}
          {inventory.cards.length < inventory.requested ? t('dueShortage') : ''}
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
            {t(c.tier === 2 ? 'dueFillCard' : 'dueRelatedCard', { page: c.page })}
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
                {t('dueResume')}
              </Button>
            ))}
          {reveal && (
            <>
              <p>
                {t(reveal.correct ? 'dueCorrect' : 'dueIncorrect', {
                  answer: card.options[reveal.answer_index]
                })}
              </p>
              <p>{reveal.explanation}</p>
              {reveal.source_quote && <blockquote>{reveal.source_quote}</blockquote>}
              <p>{t('dueChooseRating')}</p>
              {(reveal.correct ? [1, 2, 3, 4] : [1]).map((r) => (
                <Button key={r} disabled={busy} onClick={() => rate(r)}>
                  {t((['dueAgain', 'dueHard', 'dueGood', 'dueEasy'] as const)[r - 1])}
                </Button>
              ))}
            </>
          )}
        </div>
      )}
      {busy && <p role="status">{t('dueChecking')}</p>}
      {message && <p role="status">{t(message)}</p>}
    </section>
  )
}
