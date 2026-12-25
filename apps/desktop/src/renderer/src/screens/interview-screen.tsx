import { useEffect, useRef, useState, type FormEvent } from 'react'
import { OpinionBank } from '../opinions/opinion-bank'
import { AnswerPractice } from '../interview/coaching'
import { HomeStateInterviewPack } from '../interview/home-state-pack'
import { AdaptiveInterviewPanel } from '../interview/adaptive-panel'
import {
  buildPracticeQuestions,
  PANEL_STYLES,
  TOPIC_FIELDS,
  TOPIC_LIMIT,
  type PracticeQuestion
} from '../interview/practice-questions'

const inputClass =
  'w-full min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
const mainButton =
  'min-h-11 rounded-lg bg-accent px-4 py-2 font-semibold text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
const quietButton =
  'min-h-11 rounded-lg border border-line px-4 py-2 text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

type Rehearsal = {
  questions: PracticeQuestion[]
  position: number
  draft: string
  revision: number
}

export function InterviewScreen(): React.JSX.Element {
  const [adaptive, setAdaptive] = useState(false)
  const [rehearsal, setRehearsal] = useState<Rehearsal>()
  const [checklist, setChecklist] = useState(false)
  const [cleared, setCleared] = useState(false)
  const questionHeading = useRef<HTMLHeadingElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const question = rehearsal?.questions[rehearsal.position]

  useEffect(() => {
    if (question) questionHeading.current?.focus()
    else if (cleared) startButton.current?.focus()
  }, [question, cleared])

  function start(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const questions = buildPracticeQuestions(new FormData(event.currentTarget))
    setCleared(false)
    setRehearsal({ questions, position: 0, draft: '', revision: 0 })
  }

  function finish(): void {
    setRehearsal(undefined)
    setCleared(true)
  }

  return (
    <section className="flex max-w-4xl min-w-0 flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Interview Room</h1>
        <p className="mt-1 max-w-prose text-muted">
          No microphone or camera is used by default. Start text practice to type or optionally
          record a private spoken answer.
        </p>
      </header>
      <p className="max-w-prose text-sm text-muted">
        Original practice questions, not predictions. Topics and drafts stay private unless you
        explicitly save an answer for review. AI review needs a separate action. Leaving clears
        unsaved practice, not saved answers.
      </p>

      <div>
        <button
          type="button"
          className={quietButton}
          aria-expanded={adaptive}
          onClick={() => {
            setRehearsal(undefined)
            setCleared(false)
            setAdaptive(!adaptive)
          }}
        >
          {adaptive ? 'Leave adaptive panel (clears transcript)' : 'Open adaptive two-way panel'}
        </button>
      </div>
      {adaptive ? (
        <AdaptiveInterviewPanel />
      ) : rehearsal && question ? (
        <section
          aria-labelledby="interview-question"
          className="min-w-0 border-l-4 border-accent pl-5"
        >
          <h2
            id="interview-question"
            tabIndex={-1}
            ref={questionHeading}
            aria-describedby={
              question.topic ? 'interview-topic interview-prompt' : 'interview-prompt'
            }
            className="text-sm font-semibold text-muted"
          >
            Question {rehearsal.position + 1} of {rehearsal.questions.length}
          </h2>
          {question.topic && (
            <p id="interview-topic" className="mt-2 wrap-anywhere text-sm text-muted">
              Topic: <bdi>{question.topic}</bdi>
            </p>
          )}
          <p id="interview-prompt" className="mt-2 max-w-prose font-serif text-2xl leading-snug">
            {question.text}
          </p>
          <div className="mt-5">
            <label htmlFor="interview-answer" className="mb-1 block font-medium">
              Private answer draft
            </label>
            <textarea
              key={rehearsal.position}
              id="interview-answer"
              value={rehearsal.draft}
              onChange={(event) =>
                setRehearsal({
                  ...rehearsal,
                  draft: event.target.value,
                  revision: rehearsal.revision + 1
                })
              }
              className={inputClass}
              rows={5}
              maxLength={2500}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="interview-self-review"
            />
            <p id="interview-self-review" className="mt-1 text-sm text-muted">
              Self-check: Did you answer directly, give one concrete example, and acknowledge a
              limitation?
            </p>
          </div>
          <AnswerPractice
            question={rehearsal.position}
            prompt={question.text}
            draft={rehearsal.draft}
            revision={rehearsal.revision}
          />
          <div className="mt-5 flex flex-wrap gap-2">
            {rehearsal.position + 1 < rehearsal.questions.length && (
              <button
                type="button"
                className={mainButton}
                onClick={() =>
                  setRehearsal({ ...rehearsal, position: rehearsal.position + 1, draft: '' })
                }
              >
                Next question (clears draft)
              </button>
            )}
            <button
              type="button"
              className={
                rehearsal.position + 1 < rehearsal.questions.length ? quietButton : mainButton
              }
              onClick={finish}
            >
              Finish and clear
            </button>
          </div>
        </section>
      ) : (
        <form className="grid min-w-0 gap-4" autoComplete="off" onSubmit={start}>
          <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-lg font-semibold">Choose your practice topics</legend>
            <p className="text-sm text-muted sm:col-span-2">
              Optional DAF topics. Use short themes, not your name, address or application number.
            </p>
            {TOPIC_FIELDS.map(([key, label]) => (
              <label key={key} className="grid min-w-0 gap-1 text-sm font-medium">
                {label}
                <input
                  name={key}
                  maxLength={TOPIC_LIMIT}
                  spellCheck={false}
                  className={inputClass}
                />
              </label>
            ))}
          </fieldset>
          <label className="grid max-w-xs gap-1 text-sm font-medium">
            Panel style
            <select className={inputClass} name="panel">
              {PANEL_STYLES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div>
            <button ref={startButton} type="submit" className={mainButton}>
              Start text practice
            </button>
          </div>
          {cleared && (
            <p role="status" className="text-sm text-muted">
              Practice cleared.
            </p>
          )}
        </form>
      )}

      <aside className="border-t border-line pt-4">
        <button
          type="button"
          className={quietButton}
          aria-expanded={checklist}
          aria-controls="interview-checklist"
          onClick={() => setChecklist((shown) => !shown)}
        >
          Optional setup checklist
        </button>
        <ul
          id="interview-checklist"
          hidden={!checklist}
          className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted"
        >
          <li>Choose a quiet spot and put the question screen at eye level.</li>
          <li>If practicing on camera elsewhere, check that your face is well lit.</li>
          <li>If rehearsing in interview clothes, check comfort and freedom to sit upright.</li>
        </ul>
      </aside>
      <HomeStateInterviewPack />
      <OpinionBank />
    </section>
  )
}
