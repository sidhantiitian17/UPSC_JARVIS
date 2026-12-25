import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { problem } from './bank-meta'

type Schemas = components['schemas']
type Topic = Schemas['StudiedTopic']
type Draft = Schemas['DraftOut']
type Directive = Schemas['DraftIn']['directive']
const BASE = '/mains/questions/generator'
const field = 'mt-1 block w-full rounded-lg border border-line bg-surface p-2 text-sm'

/** A question from a topic of a finished study session, and news linked to it. Always marked generated. */
export function QuestionGenerator({
  disabled,
  onSaved
}: {
  disabled: boolean
  onSaved: () => void
}): React.JSX.Element {
  const [topics, setTopics] = useState<Topic[] | null>(null)
  const [nodeId, setNodeId] = useState('')
  const [headline, setHeadline] = useState('')
  const [directive, setDirective] = useState<Directive>('Discuss')
  const [marks, setMarks] = useState<10 | 15>(10)
  const [useAi, setUseAi] = useState(true)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [text, setText] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const topic = topics?.find((item) => item.node_id === nodeId)
  const news = topic?.headlines.find((item) => item.url === headline)
  const blocked = busy || disabled
  const forget = (): void => {
    setDraft(null)
    setText('')
    setConfirmed(false)
  }
  const run = async (work: () => Promise<void>, fallback: string): Promise<void> => {
    setBusy(true)
    setMessage('')
    try {
      await work()
    } catch (error) {
      setMessage(problem(error, fallback))
    } finally {
      setBusy(false)
    }
  }
  const chosen = {
    node_id: nodeId,
    marks,
    headline: news ? { source_id: news.source_id, url: news.url } : null
  }

  return (
    <section
      aria-label="Question from a studied topic"
      className="mt-3 flex flex-col gap-3 rounded-lg border border-line p-3"
    >
      {topics === null ? (
        <Button
          className="self-start"
          disabled={blocked}
          onClick={() =>
            void run(
              async () =>
                setTopics((await api<Schemas['StudiedTopics']>('GET', `${BASE}/topics`)).topics),
              'Your studied topics could not load.'
            )
          }
        >
          Make a question from what I studied
        </Button>
      ) : (
        <>
          <h3 className="font-medium">Question from a studied topic</h3>
          {topics.length === 0 ? (
            <p className="text-sm text-muted">
              No studied topics yet. Finish a study session with a syllabus topic first.
            </p>
          ) : (
            <>
              <label className="text-sm font-medium">
                Studied topic
                <select
                  className={field}
                  value={nodeId}
                  disabled={blocked}
                  onChange={(event) => {
                    setNodeId(event.target.value)
                    setHeadline('')
                    forget()
                  }}
                >
                  <option value="">Choose a topic</option>
                  {topics.map((item) => (
                    <option key={item.node_id} value={item.node_id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>
              {topic && (
                <label className="text-sm font-medium">
                  Linked news (optional)
                  <select
                    className={field}
                    value={headline}
                    disabled={blocked || topic.headlines.length === 0}
                    onChange={(event) => {
                      setHeadline(event.target.value)
                      forget()
                    }}
                  >
                    <option value="">
                      {topic.headlines.length ? 'No headline' : 'No headline is linked to it yet'}
                    </option>
                    {topic.headlines.map((item) => (
                      <option key={item.url} value={item.url}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid gap-3 min-[610px]:grid-cols-2">
                <label className="text-sm font-medium">
                  Directive word
                  <select
                    className={field}
                    value={directive}
                    disabled={blocked}
                    onChange={(event) => {
                      setDirective(event.target.value as Directive)
                      forget()
                    }}
                  >
                    <option>Discuss</option>
                    <option>Analyse</option>
                    <option>Evaluate</option>
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Marks for this question
                  <select
                    className={field}
                    value={marks}
                    disabled={blocked}
                    onChange={(event) => {
                      setMarks(event.target.value === '15' ? 15 : 10)
                      forget()
                    }}
                  >
                    <option value="10">10 marks · 150 words · 7 minutes</option>
                    <option value="15">15 marks · 250 words · 11 minutes</option>
                  </select>
                </label>
              </div>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={useAi}
                  disabled={blocked}
                  onChange={(event) => setUseAi(event.target.checked)}
                />
                Let study AI word it, if it is on in Settings. It gets the topic and the headline
                title only.
              </label>
              <Button
                className="self-start"
                disabled={blocked || !topic}
                onClick={() =>
                  void run(async () => {
                    forget()
                    const made = await api<Draft>('POST', `${BASE}/draft`, {
                      ...chosen,
                      directive,
                      use_ai: useAi
                    })
                    setDraft(made)
                    setText(made.prompt)
                  }, 'A question could not be made.')
                }
              >
                {busy ? 'Working…' : draft ? 'Make it again' : 'Make question'}
              </Button>
            </>
          )}
          {draft && (
            <div className="flex flex-col gap-3 border-t border-line pt-3">
              <p className="text-sm font-medium">
                {draft.label} ·{' '}
                {draft.method === 'ai' ? `written by AI (${draft.model})` : 'template'}
              </p>
              {draft.notice && <p className="text-sm text-muted">{draft.notice}</p>}
              <label className="text-sm font-medium">
                Generated question
                <textarea
                  className={field}
                  rows={4}
                  maxLength={2000}
                  value={text}
                  disabled={blocked}
                  onChange={(event) => {
                    setText(event.target.value)
                    setConfirmed(false)
                  }}
                />
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={blocked || !text.trim()}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                I read this question and want to practise it.
              </label>
              <Button
                className="self-start"
                variant="primary"
                disabled={blocked || !confirmed || !text.trim()}
                onClick={() =>
                  void run(async () => {
                    await api('POST', `${BASE}/save`, {
                      ...chosen,
                      method: draft.method,
                      prompt: text.trim(),
                      confirmed: true
                    })
                    forget()
                    setMessage('Saved in the bank as a generated question.')
                    onSaved()
                  }, 'The question could not be saved. Your text is still here.')
                }
              >
                Save generated question
              </Button>
            </div>
          )}
          <Button
            className="self-start"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              forget()
              setNodeId('')
              setHeadline('')
              setMessage('')
              setTopics(null)
            }}
          >
            Close
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
