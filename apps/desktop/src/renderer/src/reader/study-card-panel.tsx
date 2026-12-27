import { useEffect, useState } from 'react'
import { api, type ChunkInfo } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import {
  READER_PRACTICE_MESSAGES,
  type ReaderPracticeMessageKey
} from '../i18n/screens/reader-practice'
import { screenText } from '../i18n/screens/types'
import { Button } from '../components/ui/button'

type Card = { before: string; answer: string; after: string }
type Schedulable = {
  preview_id: string
  stem: string
  options: string[]
  answer_index: number
  source_quote: string
}
type Preview = {
  document_id: number
  chunk_id: number
  page: number
  ordinal: number
  cards: Card[]
  source_digest?: string
  schedulable?: Schedulable[]
}

export function StudyCardPanel({
  documentId,
  chunk,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  onClose: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: ReaderPracticeMessageKey, vars?: Record<string, string | number>): string =>
    screenText(READER_PRACTICE_MESSAGES, locale, key, vars)
  const [cards, setCards] = useState<Card[] | null>(null)
  const [error, setError] = useState(false)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [receipt, setReceipt] = useState<{ digest: string; choices: Schedulable[] } | null>(null)
  const [scheduling, setScheduling] = useState(false)
  const [chosen, setChosen] = useState(0)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState<ReaderPracticeMessageKey | ''>('')
  const route = `/library/documents/${documentId}/chunks/${chunk.id}/study-cards`

  useEffect(() => {
    let alive = true
    api<Preview>('GET', route)
      .then((preview) => {
        if (!alive) return
        if (
          preview.document_id !== documentId ||
          preview.chunk_id !== chunk.id ||
          preview.page !== chunk.page ||
          preview.ordinal !== chunk.ordinal ||
          !Array.isArray(preview.cards) ||
          preview.cards.length > 3 ||
          preview.cards.some(
            (card) =>
              !card ||
              typeof card.before !== 'string' ||
              typeof card.answer !== 'string' ||
              !card.answer ||
              typeof card.after !== 'string' ||
              card.before + card.answer + card.after !== chunk.text
          )
        ) {
          setError(true)
          return
        }
        setCards(preview.cards)
        if (
          typeof preview.source_digest === 'string' &&
          /^[a-f0-9]{64}$/.test(preview.source_digest) &&
          Array.isArray(preview.schedulable) &&
          preview.schedulable.length <= 3 &&
          preview.schedulable.every(
            (cloze) =>
              cloze &&
              /^[a-f0-9]{64}$/.test(cloze.preview_id) &&
              typeof cloze.stem === 'string' &&
              cloze.stem.includes('_____') &&
              Array.isArray(cloze.options) &&
              cloze.options.length === 4 &&
              cloze.options.every((option) => typeof option === 'string' && option.length > 0) &&
              Number.isInteger(cloze.answer_index) &&
              cloze.answer_index >= 0 &&
              cloze.answer_index < 4 &&
              typeof cloze.source_quote === 'string' &&
              chunk.text.includes(cloze.source_quote)
          )
        ) {
          setReceipt({ digest: preview.source_digest, choices: preview.schedulable })
        }
      })
      .catch(() => {
        if (alive) setError(true)
      })
    return () => {
      alive = false
    }
  }, [route, documentId, chunk.id, chunk.page, chunk.ordinal, chunk.text])

  const card = cards?.[index]
  const selected = receipt?.choices[chosen]
  const saveSelected = async (): Promise<void> => {
    if (!confirmed || !receipt || !selected || busy) return
    setBusy(true)
    setConfirmed(false)
    setSaveStatus('')
    try {
      const saved = await api<{ card_id: number; question_id: number }>('POST', route + '/save', {
        source_digest: receipt.digest,
        preview_id: selected.preview_id,
        confirmed: true
      })
      if (!Number.isInteger(saved.card_id) || saved.card_id < 1)
        throw new Error('Invalid save receipt')
      setSaveStatus('practiceSaved')
    } catch {
      setSaveStatus('practiceSaveFailed')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label={copy('practiceRegion')}
      className="mt-2 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{copy('practiceTitle')}</h3>
        <Button variant="ghost" onClick={onClose}>
          {copy('practiceClose')}
        </Button>
      </header>
      <p className="text-muted">
        {copy('practiceLocator', { page: chunk.page, ordinal: chunk.ordinal + 1 })}
      </p>
      {error ? (
        <p role="alert">{copy('practiceVerifyFailed')}</p>
      ) : cards === null ? (
        <p role="status">{copy('practiceVerifying')}</p>
      ) : card ? (
        <>
          <p className="text-muted">
            {copy('practiceCount', { index: index + 1, total: cards.length })}
          </p>
          <p className="whitespace-pre-wrap break-words" aria-live="polite">
            {card.before}
            {revealed ? (
              <strong>{card.answer}</strong>
            ) : (
              <span aria-label={copy('practiceMissing')}>_____</span>
            )}
            {card.after}
          </p>
          {!revealed ? (
            <Button onClick={() => setRevealed(true)}>{copy('practiceReveal')}</Button>
          ) : (
            <Button
              onClick={() => {
                if (index + 1 === cards.length) onClose()
                else {
                  setIndex(index + 1)
                  setRevealed(false)
                }
              }}
            >
              {copy(index + 1 === cards.length ? 'practiceFinish' : 'practiceNext')}
            </Button>
          )}
        </>
      ) : (
        <p>{copy('practiceEmpty')}</p>
      )}
      {!error &&
        receipt &&
        (receipt.choices.length === 0 ? (
          <p className="text-xs text-muted">{copy('practiceNoCloze')}</p>
        ) : (
          <div className="flex flex-col items-start gap-2 border-t border-line pt-2">
            <Button
              disabled={busy}
              onClick={() => {
                setScheduling(!scheduling)
                setConfirmed(false)
                setSaveStatus('')
              }}
            >
              {copy(scheduling ? 'practiceHide' : 'practiceReview')}
            </Button>
            {scheduling && selected && (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  {copy('practiceChoose')}
                  <select
                    value={chosen}
                    disabled={busy}
                    onChange={(e) => {
                      setChosen(Number(e.target.value))
                      setConfirmed(false)
                      setSaveStatus('')
                    }}
                  >
                    {receipt.choices.map((q, index) => (
                      <option key={q.preview_id} value={index}>
                        {copy('practiceOption', { index: index + 1 })}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{selected.stem}</p>
                <ol className="list-decimal pl-5 text-sm">
                  {selected.options.map((option, index) => (
                    <li key={index}>
                      {option}
                      {index === selected.answer_index ? copy('practiceSourceAnswer') : ''}
                    </li>
                  ))}
                </ol>
                <blockquote className="text-sm text-muted">{selected.source_quote}</blockquote>
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    disabled={busy}
                  />
                  {copy('practiceConfirm')}
                </label>
                <Button disabled={!confirmed || busy} onClick={() => void saveSelected()}>
                  {copy('practiceSave')}
                </Button>
                {saveStatus && (
                  <p role="status" className="text-sm">
                    {copy(saveStatus)}
                  </p>
                )}
              </>
            )}
          </div>
        ))}
    </section>
  )
}
