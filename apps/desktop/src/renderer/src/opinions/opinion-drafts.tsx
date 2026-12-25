import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { field } from '../interview/profile/styles'
import { useRun } from '../interview/profile/use-run'

type Schemas = components['schemas']
type Draft = Schemas['OpinionDraft']
type Headline = Schemas['CurrentAffairsEntryOut']
const PATH = '/interview/opinion-drafts'
const MAX_HEADLINES = 3
const PARTS = [
  ['pro', 'Arguments in favour'],
  ['con', 'Arguments on the other side'],
  ['tradeoff', 'What has to be traded off'],
  ['conclusion', 'My view']
] as const
type Part = (typeof PARTS)[number][0]
type Text = Record<Part | 'issue', string>
const STATUS: Record<Draft['status'], string> = {
  guide: 'Started, not written yet',
  unverified: 'Unverified AI draft',
  in_opinion_bank: 'In your opinion bank'
}
const key = (h: Headline): string => `${h.source_id} ${h.url}`

function DraftEditor({
  draft,
  busy,
  onKeep,
  onDelete
}: {
  draft: Draft
  busy: boolean
  onKeep: (text: Text) => void
  onDelete: () => void
}): React.JSX.Element {
  const [text, setText] = useState<Text>({
    issue: draft.issue,
    pro: draft.parts.pro ?? '',
    con: draft.parts.con ?? '',
    tradeoff: draft.parts.tradeoff ?? '',
    conclusion: draft.parts.conclusion ?? ''
  })
  const [mine, setMine] = useState(false)
  const change = (part: keyof Text, value: string): void => {
    setText({ ...text, [part]: value })
    setMine(false)
  }
  const done = draft.status === 'in_opinion_bank'
  return (
    <section aria-label="Opinion draft" className="flex flex-col gap-3">
      <h3 className="font-semibold">{STATUS[draft.status]}</h3>
      {draft.status === 'unverified' && (
        <p className="text-sm">
          AI ({draft.model}) wrote this from the headlines only. Check it and rewrite every part
          before it can enter your opinion bank.
        </p>
      )}
      {draft.figures_to_check.length > 0 && (
        <p className="text-sm">
          Not in the headlines, so check or remove: {draft.figures_to_check.join(', ')}
        </p>
      )}
      <ul aria-label="Headlines behind this draft" className="list-disc pl-5 text-sm">
        {draft.headlines.map((h) => (
          <li key={h.url} className="wrap-anywhere">
            {h.title} <span className="text-muted">({h.source_name})</span>
          </li>
        ))}
      </ul>
      {!done && (
        <>
          <label className="text-sm font-semibold">
            Issue in one line
            <input
              className={field}
              maxLength={200}
              value={text.issue}
              onChange={(e) => change('issue', e.target.value)}
            />
          </label>
          {PARTS.map(([part, label]) => (
            <label key={part} className="text-sm font-semibold">
              {label}
              <span className="block font-normal text-muted">{draft.guide[part]}</span>
              <textarea
                className={field}
                rows={4}
                maxLength={1200}
                value={text[part]}
                onChange={(e) => change(part, e.target.value)}
              />
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
            This is now my own reasoning, and I checked its facts
          </label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!done && (
          <Button
            variant="primary"
            disabled={busy || !mine || Object.values(text).some((t) => !t.trim())}
            onClick={() => onKeep(text)}
          >
            Keep in opinion bank
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={onDelete}>
          Delete draft
        </Button>
      </div>
    </section>
  )
}

export function OpinionDrafts(): React.JSX.Element {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [headlines, setHeadlines] = useState<Headline[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [open, setOpen] = useState<Draft | null>(null)
  const { busy, error, run } = useRun()

  useEffect(() => {
    let current = true
    api<Draft[]>('GET', PATH)
      .then((found) => current && setDrafts(found))
      .catch(() => undefined) // starting a new draft reports its own error
    return () => {
      current = false
    }
  }, [open])
  const start = (use_ai: boolean): void =>
    void run(async (alive) => {
      const refs = (headlines ?? [])
        .filter((h) => chosen.includes(key(h)))
        .map(({ source_id, url }) => ({ source_id, url }))
      const next = await api<Draft>('POST', PATH, { headlines: refs, use_ai })
      if (!alive()) return
      setOpen(next)
      setHeadlines(null)
      setChosen([])
    })
  return (
    <Card
      role="region"
      aria-label="Opinions from headlines"
      className="flex max-w-4xl flex-col gap-4"
    >
      <div>
        <h2 className="text-xl font-semibold">Form an opinion from the news</h2>
        <p className="mt-1 text-sm text-muted">
          Choose up to three saved headlines and write both sides. With AI, only the headlines and
          their summaries are sent to the AI you allowed in Settings.
        </p>
      </div>
      {headlines === null ? (
        <div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async (alive) => {
                const found = await api<Schemas['CurrentAffairsDigestOut']>(
                  'GET',
                  '/current-affairs/digest?limit=50'
                )
                if (alive()) setHeadlines(found.items)
              })
            }
          >
            Choose saved headlines
          </Button>
        </div>
      ) : headlines.length === 0 ? (
        <p className="text-sm">No headline is saved yet. Add some in Current affairs first.</p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold">Saved headlines</legend>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line p-2">
            {headlines.map((h) => (
              <label key={key(h)} className="flex gap-2 py-1 text-sm wrap-anywhere">
                <input
                  type="checkbox"
                  checked={chosen.includes(key(h))}
                  disabled={!chosen.includes(key(h)) && chosen.length >= MAX_HEADLINES}
                  onChange={(e) =>
                    setChosen(
                      e.target.checked ? [...chosen, key(h)] : chosen.filter((k) => k !== key(h))
                    )
                  }
                />
                {h.title}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={busy || !chosen.length}
              onClick={() => start(false)}
            >
              Write it myself
            </Button>
            <Button disabled={busy || !chosen.length} onClick={() => start(true)}>
              Draft both sides with AI
            </Button>
            <Button variant="ghost" onClick={() => setHeadlines(null)}>
              Cancel
            </Button>
          </div>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {open?.note && <p className="text-sm">No AI draft: {open.note} You can write it yourself.</p>}
      {open && (
        <DraftEditor
          key={`${open.id}:${open.status}`}
          draft={open}
          busy={busy}
          onKeep={(text) =>
            void run(async (alive) => {
              const next = await api<Draft>('POST', `${PATH}/${open.id}/keep`, {
                ...text,
                confirmed: true
              })
              if (alive()) setOpen(next)
            })
          }
          onDelete={() =>
            void run(async (alive) => {
              await api('DELETE', `${PATH}/${open.id}`)
              if (alive()) setOpen(null)
            })
          }
        />
      )}
      {drafts.length > 0 && (
        <ul aria-label="Opinion drafts" className="flex flex-col gap-1 text-sm">
          {drafts.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                className="min-h-10 text-left text-accent underline wrap-anywhere"
                onClick={() => setOpen(d)}
              >
                {d.issue}
              </button>{' '}
              <span className="text-muted">{STATUS[d.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
