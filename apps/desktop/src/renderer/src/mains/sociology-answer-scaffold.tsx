import { useId, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { SociologyGroundedPanel } from './sociology-grounded-panel'
import { detectDirective, GUIDES, type Directive } from './directive-guide'
import {
  composeSociologyNotes,
  EMPTY_NOTES,
  scaffoldGuidance,
  SECTIONS,
  type Notes,
  type SociologyPaper
} from './sociology-scaffold-guide'

const field = 'mt-1 w-full rounded border border-line bg-surface px-3 py-2 text-sm'

type ThinkerTemplate = {
  node_id: string
  paper: SociologyPaper
  title: string
  source: string
  reviewed: boolean
  sections: string[]
}
type TemplatesLoad = {
  paper: SociologyPaper
  templates: ThinkerTemplate[]
  rubric_snapshot: {
    label: string
    revision: number
    criteria: { id: string; title: string; weight: number; self_check: string }[]
  }
  note: string
}

export function SociologyAnswerScaffold({
  prompt,
  disabled,
  remaining,
  onAppend,
  draft,
  onGroundedAppend
}: {
  prompt?: unknown
  disabled: boolean
  remaining: number
  onAppend: (text: string) => void
  draft?: string
  onGroundedAppend?: (note: string, expectedDraft: string) => void
}): React.JSX.Element {
  const id = useId()
  const [paper, setPaper] = useState<SociologyPaper>('I')
  const [directive, setDirective] = useState<Directive | ''>('')
  const [notes, setNotes] = useState<Notes>(EMPTY_NOTES)
  const [approved, setApproved] = useState(false)
  const [loaded, setLoaded] = useState<TemplatesLoad | null>(null)
  const [templateId, setTemplateId] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const suggestion = typeof prompt === 'string' ? detectDirective(prompt).suggestion : null
  const guidance = scaffoldGuidance(directive, paper)
  const notesPreview = composeSociologyNotes(notes)
  const template =
    loaded?.paper === paper
      ? loaded.templates.find((row) => row.node_id === templateId && row.reviewed === false)
      : undefined
  const preview = template
    ? notesPreview
      ? `${template.title}\n\n${notesPreview}`
      : template.title
    : notesPreview
  const fits = preview.length <= Math.max(0, remaining)
  const eligible = !disabled && !!directive && !!notesPreview && fits

  async function loadTemplates(): Promise<void> {
    if (disabled || loading) return
    setLoading(true)
    setLoadError('')
    try {
      const body = await api<Omit<TemplatesLoad, 'paper'>>(
        'GET',
        `/mains/sociology/templates?paper=${paper}`
      )
      setLoaded({ ...body, paper })
      setTemplateId('')
      setApproved(false)
    } catch {
      setLoaded(null)
      setTemplateId('')
      setLoadError('Thinker templates could not load. Your notes are unchanged.')
    } finally {
      setLoading(false)
    }
  }

  function changeNote(key: keyof Notes, value: string): void {
    setApproved(false)
    setNotes((previous) => ({ ...previous, [key]: value }))
  }

  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2">
        Sociology I/II answer scaffold
      </summary>
      <section
        aria-label="Owner-written Sociology answer scaffold"
        className="mt-3 flex flex-col gap-3"
      >
        <p className="text-sm text-muted">
          Work through the question with writing prompts, then optionally append your own notes to
          the unsaved answer. No model, fact, scholar attribution, official answer or score is
          supplied. Use only the sections that are relevant.
        </p>
        <fieldset disabled={disabled} className="flex flex-wrap gap-3">
          <legend className="sr-only">Choose paper and directive</legend>
          <label className="text-sm font-medium">
            Sociology paper
            <select
              value={paper}
              className={field}
              onChange={(event) => {
                setApproved(false)
                setLoaded(null)
                setTemplateId('')
                setPaper(event.target.value === 'II' ? 'II' : 'I')
              }}
            >
              <option value="I">Paper I · Concepts and theory</option>
              <option value="II">Paper II · Indian society</option>
            </select>
          </label>
          <label className="text-sm font-medium">
            Sociology directive
            <select
              className={field}
              value={directive}
              onChange={(event) => {
                const value = event.target.value
                setApproved(false)
                setDirective(
                  Object.prototype.hasOwnProperty.call(GUIDES, value) ? (value as Directive) : ''
                )
              }}
            >
              <option value="">Choose a directive</option>
              {Object.keys(GUIDES).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <p className="text-xs text-muted">
          {suggestion
            ? `Possible leading directive: ${suggestion}. Confirm it yourself; text matching is not semantic interpretation.`
            : 'Choose the directive manually; no clear single leading directive was detected.'}
        </p>
        <div className="rounded border border-line p-3">
          <Button disabled={disabled || loading} onClick={() => void loadTemplates()}>
            Load thinker templates and rubric snapshot
          </Button>
          {loadError && (
            <p role="status" className="mt-2 text-sm text-danger">
              {loadError}
            </p>
          )}
          {loaded?.paper === paper && (
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-xs text-muted">{loaded.note}</p>
              <label className="text-sm font-medium">
                Thinker template (title only)
                <select
                  value={templateId}
                  className={field}
                  disabled={disabled}
                  onChange={(event) => {
                    setApproved(false)
                    setTemplateId(event.target.value)
                  }}
                >
                  <option value="">No template heading</option>
                  {loaded.templates
                    .filter((row) => row.paper === paper && row.reviewed === false)
                    .map((row) => (
                      <option key={row.node_id} value={row.node_id}>
                        {row.title}
                      </option>
                    ))}
                </select>
              </label>
              {template && (
                <ul className="list-disc pl-5 text-xs text-muted">
                  {template.sections.map((section) => (
                    <li key={section}>{section}</li>
                  ))}
                </ul>
              )}
              <div>
                <h3 className="text-sm font-semibold">
                  {loaded.rubric_snapshot.label} · revision {loaded.rubric_snapshot.revision}
                </h3>
                <p className="text-xs text-muted">
                  Self-review only, not an official marking scheme. Later rubric edits do not change
                  this snapshot; load again to refresh it.
                </p>
                <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                  {loaded.rubric_snapshot.criteria.map((criterion) => (
                    <li key={criterion.id}>
                      {criterion.title} · {criterion.weight} — {criterion.self_check}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
        {draft !== undefined && onGroundedAppend && (
          <SociologyGroundedPanel
            key={paper}
            paper={paper}
            draft={draft}
            disabled={disabled}
            remaining={remaining}
            onAppend={onGroundedAppend}
          />
        )}
        <fieldset disabled={disabled} className="flex flex-col gap-3">
          <legend className="sr-only">Your optional notes</legend>
          {SECTIONS.map(([key, label]) => (
            <div key={key}>
              <label htmlFor={`${id}-${key}`} className="text-sm font-medium">
                {label}
              </label>
              <p id={`${id}-hint-${key}`} className="text-xs text-muted">
                {guidance[key]}
              </p>
              <textarea
                id={`${id}-${key}`}
                aria-describedby={`${id}-hint-${key}`}
                rows={2}
                maxLength={1200}
                value={notes[key]}
                className={field}
                onChange={(event) => changeNote(key, event.target.value)}
              />
            </div>
          ))}
        </fieldset>
        <div className="rounded border border-line p-3">
          <h3 className="text-sm font-semibold">Exact append preview</h3>
          {preview ? (
            <pre
              aria-label="Owner notes preview"
              className="mt-2 whitespace-pre-wrap break-words text-sm"
            >
              {preview}
            </pre>
          ) : (
            <p className="mt-2 text-sm text-muted">No owner-written notes to append.</p>
          )}
          <p className="mt-2 text-xs text-muted">
            {preview.length} characters · {Math.max(0, remaining)} available in the unsaved answer
          </p>
          {!fits && (
            <p className="text-sm text-danger">This preview does not fit the current draft.</p>
          )}
          <label className="mt-2 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={approved && eligible}
              disabled={!eligible}
              onChange={(event) => setApproved(event.target.checked)}
            />
            Append this preview to my unsaved answer. I will review it as my own writing.
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              disabled={!eligible || !approved}
              onClick={() => {
                if (!approved || !eligible) return
                onAppend(preview)
                setApproved(false)
              }}
            >
              Append scaffold to unsaved answer
            </Button>
            <Button
              variant="ghost"
              disabled={disabled || !preview}
              onClick={() => {
                setApproved(false)
                setNotes(EMPTY_NOTES)
              }}
            >
              Clear scaffold notes
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted">
          Changing any note, paper, directive or template clears append consent. This template does
          not verify your factual claims or sources, save a draft or submit an answer. Save draft
          and Finish answer remain separate owner actions. Session notes disappear when you leave
          the draft.
        </p>
      </section>
    </details>
  )
}
