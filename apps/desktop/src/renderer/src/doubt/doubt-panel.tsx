import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { TextOrigin } from '../reader/text-origin'
import { ReportWrong } from '../screens/platform-status'
import { useTimer } from '../timer/timer-context'
import { DoubtVoice } from './doubt-voice'
import { ReadAloud } from './read-aloud'

type Schemas = components['schemas']
type Hint = Schemas['DoubtHint']
type Answer = Schemas['DoubtAnswer']
type Place = Schemas['DoubtPlace']
type Open = (place: Place) => void

const MAX = 500

function problem(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string'
    ? detail
    : 'That did not work. Check that the local service is running, then try again.'
}

function PlaceLink({ place, open }: { place: Place; open: Open }): React.JSX.Element {
  return (
    <>
      <button
        type="button"
        className="text-left text-sm text-accent underline wrap-anywhere"
        onClick={() => open(place)}
      >
        {place.title}, page {place.page}, paragraph {place.paragraph}
      </button>
      <TextOrigin chunk={place} />
    </>
  )
}

function SearchedFor({ terms }: { terms: string[] }): React.JSX.Element | null {
  if (terms.length === 0) return null
  return <p className="text-sm text-muted">Searched for: {terms.join(', ')}</p>
}

function HintView({ hint, open }: { hint: Hint; open: Open }): React.JSX.Element {
  return (
    <section aria-label="Hint" className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="font-semibold">{hint.kind === 'ai' ? 'AI hint' : 'Hint'}</h3>
      {hint.status === 'none' && <p>Nothing in your books matches this doubt.</p>}
      {hint.status === 'weak' && (
        <p>Your books may not cover this. This is the closest place, and it may not answer it:</p>
      )}
      {hint.kind === 'ai' && <p className="leading-relaxed wrap-anywhere">{hint.text}</p>}
      {hint.kind === 'book' && (
        <p>
          {hint.text
            ? 'Try to fill the blanks, then check the line at the place below.'
            : 'Open the place below and look for the answer there.'}
        </p>
      )}
      {hint.kind === 'book' && hint.text && (
        <blockquote className="rounded-lg border border-line p-3 wrap-anywhere">
          {hint.text}
        </blockquote>
      )}
      {hint.place && (
        <p>
          <PlaceLink place={hint.place} open={open} />
        </p>
      )}
      {hint.kind === 'ai' && (
        <p className="text-sm text-muted">
          Written by AI ({hint.model}). The app checked that it does not repeat the answer’s words,
          not that it is a good hint.
        </p>
      )}
      <SearchedFor terms={hint.terms} />
      {hint.notice && <p className="text-sm text-muted">{hint.notice}</p>}
      {hint.text && <ReadAloud text={hint.text} />}
    </section>
  )
}

function AnswerView({ answer, open }: { answer: Answer; open: Open }): React.JSX.Element {
  const { turn, hinglish } = answer
  const heading =
    turn.status === 'not_in_books'
      ? 'Closest passages, which may not answer this'
      : 'Best passages in your books'
  return (
    <section aria-label="Full answer" className="flex flex-col gap-3 border-t border-line pt-4">
      <h3 className="font-semibold">Full answer</h3>
      {turn.status === 'not_in_books' && <p>This is not in your books.</p>}
      {turn.sentences.length > 0 ? (
        <>
          <ul aria-label="Answer" className="flex flex-col gap-3">
            {turn.sentences.map((sentence, i) => {
              const passage = turn.passages.find((p) => p.id === sentence.source)
              return (
                <li key={i} className="rounded-lg border border-line p-3 wrap-anywhere">
                  <p className="leading-relaxed">{hinglish[i] ?? sentence.text}</p>
                  {hinglish[i] && (
                    <p className="mt-1 text-sm">
                      <span className="text-muted">Original: </span>
                      <span>{sentence.text}</span>
                    </p>
                  )}
                  <blockquote className="mt-1 text-sm text-muted">“{sentence.quote}”</blockquote>
                  {passage && <PlaceLink place={passage} open={open} />}
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-muted">
            Written by AI ({turn.model}). The app checked that the quoted words are in your book,
            not that the meaning is right.
            {answer.hinglish_model &&
              ` Hinglish wording by AI (${answer.hinglish_model}), checked against the original for numbers, names and “not” only.`}
          </p>
          {turn.id > 0 && <ReportWrong kind="answer" target={String(turn.id)} />}
          {turn.dropped > 0 && (
            <p className="text-sm text-muted">
              {turn.dropped === 1 ? '1 sentence was' : `${turn.dropped} sentences were`} left out
              because your books did not back {turn.dropped === 1 ? 'it' : 'them'}.
            </p>
          )}
          <ReadAloud text={turn.sentences.map((s, i) => hinglish[i] ?? s.text).join(' ')} />
        </>
      ) : (
        turn.passages.length > 0 && (
          <section aria-label={heading} className="flex flex-col gap-2">
            <h4 className="text-sm font-semibold">{heading}</h4>
            <ul className="flex flex-col gap-2">
              {turn.passages.map((p) => (
                <li key={p.id} className="rounded-lg border border-line p-3">
                  <PlaceLink place={p} open={open} />
                  <blockquote className="mt-1 text-sm whitespace-pre-line wrap-anywhere">
                    {p.text}
                  </blockquote>
                </li>
              ))}
            </ul>
          </section>
        )
      )}
      <SearchedFor terms={answer.terms} />
      {[turn.notice, answer.notice].map(
        (notice) =>
          notice && (
            <p key={notice} className="text-sm text-muted">
              {notice}
            </p>
          )
      )}
      <p className="text-sm text-muted">Saved in Ask your books, under Earlier questions.</p>
    </section>
  )
}

/** Locked whenever Ask Jarvis is, so that answers cannot be looked up; a fresh mount clears them. */
export function DoubtPanel(): React.JSX.Element {
  const { annotationsLocked, privacyPending, privacyUncertain, privacyRevision } = useGate()
  const { state: timer } = useTimer()
  const recall = annotationsLocked || (timer.status === 'expired' && timer.kind === 'focus')
  if (privacyPending || privacyUncertain || recall)
    return (
      <p role="status" className="text-sm text-muted">
        {recall
          ? 'Doubts open again after the recall gate.'
          : 'Doubts are hidden while a privacy change is unfinished.'}
      </p>
    )
  return <Doubt key={privacyRevision} generation={privacyRevision} />
}

function Doubt({ generation }: { generation: number }): React.JSX.Element {
  const { requestReader } = useGate()
  const input = useId()
  // Folded at first: the library and the reader stay in view for a day without doubts.
  const [folded, setFolded] = useState(true)
  const [question, setQuestion] = useState('')
  const [spoken, setSpoken] = useState(false)
  const [hint, setHint] = useState<Hint | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const change = useCallback((text: string): void => {
    setQuestion(text)
    setHint(null)
    setAnswer(null)
    setError(null)
  }, [])
  const hear = (text: string): void => {
    change(question.trim() ? `${question.trim()} ${text}` : text)
    setSpoken(true)
  }

  const text = question.trim()
  const askable = text.length >= 2 && text.length <= MAX && !busy
  const ask = async <T,>(path: string, body: object, show: (found: T) => void): Promise<void> => {
    if (!askable) return
    setBusy(true)
    setError(null)
    try {
      const found = await api<T>('POST', path, { question: text, ...body })
      if (alive.current) show(found)
    } catch (e) {
      if (alive.current) setError(problem(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const askHint = (): Promise<void> => ask<Hint>('/doubt/hint', {}, setHint)
  const askAnswer = (): Promise<void> =>
    ask<Answer>('/doubt/answer', { terms: hint?.terms ?? null }, setAnswer)
  const open: Open = (place) => {
    setFolded(true)
    requestReader({ documentId: place.document_id, page: place.page })
  }

  if (folded)
    return (
      <div>
        <Button onClick={() => setFolded(false)}>
          {hint || answer ? 'Back to your doubt' : 'Ask a doubt'}
        </Button>
      </div>
    )
  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Ask a doubt</h2>
        <Button variant="ghost" onClick={() => setFolded(true)}>
          Hide
        </Button>
      </div>
      <p className="text-sm text-muted">
        Type or speak it, in Hinglish if you like. You get a hint first, then the answer from your
        own books. If you turned on study AI in Settings, the doubt and the passages found are sent
        to that AI.
      </p>
      <DoubtVoice generation={generation} onText={hear} />
      <div>
        <label htmlFor={input} className="text-sm font-semibold">
          Your doubt
        </label>
        <textarea
          id={input}
          rows={3}
          value={question}
          disabled={busy}
          spellCheck={false} // Hinglish would be underlined from end to end
          aria-describedby={spoken ? `${input}-spoken` : undefined}
          onChange={(e) => change(e.target.value)}
          className="mt-1 block w-full rounded-lg border border-line bg-app-bg p-3"
        />
        {spoken && (
          <p id={`${input}-spoken`} className="mt-1 text-sm text-muted">
            Written down from your voice. It is an estimate: correct it before you ask.
          </p>
        )}
        {text.length > MAX && (
          <p role="status" className="mt-1 text-sm text-danger">
            {text.length} of {MAX} characters. Make it shorter to ask.
          </p>
        )}
      </div>
      {hint && <HintView hint={hint} open={open} />}
      {answer && <AnswerView answer={answer} open={open} />}
      <div className="flex flex-wrap items-center gap-2">
        {!hint && !answer && (
          <>
            <Button variant="primary" disabled={!askable} onClick={() => void askHint()}>
              Give me a hint
            </Button>
            <Button variant="ghost" disabled={!askable} onClick={() => void askAnswer()}>
              Skip the hint
            </Button>
          </>
        )}
        {hint && !answer && (
          <Button variant="primary" disabled={!askable} onClick={() => void askAnswer()}>
            Show full answer
          </Button>
        )}
        {(hint || answer) && (
          <Button
            disabled={busy}
            onClick={() => {
              change('')
              setSpoken(false)
            }}
          >
            New doubt
          </Button>
        )}
      </div>
      {busy && (
        <p role="status" className="text-sm">
          Looking in your books. With AI on this can take a minute or two.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </Card>
  )
}
