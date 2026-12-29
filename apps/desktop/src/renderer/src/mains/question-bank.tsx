import { useLocale } from '../i18n/locale-context'
import { MAINS_MESSAGES, type MainsMessageKey } from '../i18n/screens/mains'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { IntroConclusionDrill } from './intro-conclusion-drill'
import { SourceQuestionBuilder } from './source-question-builder'
import { CaSavedSources } from './ca-saved-sources'
import { NativeSourceEligibility } from './native-source-eligibility'
import { QuestionGenerator } from './question-generator'
import {
  onBankChange,
  PAPER_NAMES,
  PAPERS,
  printedWords,
  type BankOrigin,
  type BankPaper
} from './bank-meta'

type Schemas = components['schemas']
type Question = Schemas['MainsQuestionOut']
type QuestionPage = Schemas['MainsQuestionPage']
type Entry = Schemas['MainsQuestionInput']
const QUESTIONS = '/mains/questions'
const fieldClass = 'mt-1 w-full rounded-lg border border-line bg-surface-2 p-2 text-sm'

type Filters = {
  topic: string
  paper: BankPaper | ''
  year: string
  marks: '' | '10' | '15'
  origin: BankOrigin | ''
}
const ORIGIN_KEYS: Record<BankOrigin, MainsMessageKey> = {
  owner: 'bankOriginOwner',
  'official-pdf': 'bankOriginOfficial',
  generated: 'bankOriginGenerated'
}
const ALL: Filters = { topic: '', paper: '', year: '', marks: '', origin: '' }

function questionPath(filters: Filters, beforeId?: number): string {
  const parts = new URLSearchParams()
  for (const [name, value] of Object.entries(filters)) if (value) parts.set(name, value)
  if (beforeId !== undefined) parts.set('before_id', String(beforeId))
  return parts.size ? `${QUESTIONS}?${parts}` : QUESTIONS
}

function QuestionEditor({
  question,
  disabled,
  onSave,
  onCancel
}: {
  question: Question | null
  disabled: boolean
  onSave: (entry: Entry) => void
  onCancel: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_MESSAGES, locale, key, vars)
  const [prompt, setPrompt] = useState(question?.prompt ?? '')
  const [topic, setTopic] = useState(question?.topic ?? '')
  const [marks, setMarks] = useState<10 | 15>(question?.marks ?? 10)
  const [provenance, setProvenance] = useState<Entry['provenance']>(
    question?.provenance ?? 'manual-authored'
  )
  const [attribution, setAttribution] = useState(question?.attribution ?? '')
  const [paper, setPaper] = useState<BankPaper | ''>(question?.paper ?? '')
  const [year, setYear] = useState(question?.year ? String(question.year) : '')
  const [limit, setLimit] = useState(question?.word_limit ? String(question.word_limit) : '')
  const [permission, setPermission] = useState(false)
  const origin = question?.origin ?? 'owner'
  const supplied = origin === 'owner' && provenance === 'manual-supplied'
  const allowed = !disabled && !!prompt.trim() && !!topic.trim() && (!supplied || permission)

  return (
    <form
      className="mt-4 space-y-3 rounded-lg border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!allowed) return
        onSave({
          prompt,
          topic,
          marks,
          provenance,
          attribution,
          // An imported question was confirmed when it was saved.
          allow_private_use: permission || origin !== 'owner',
          ...(paper && { paper }),
          ...(year && { year: Number(year) }),
          ...(limit && { word_limit: Number(limit) })
        })
      }}
    >
      <label className="block text-sm font-medium">
        {m('bankQuestion')}
        <textarea
          className={fieldClass}
          rows={3}
          maxLength={2000}
          required
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <div className="grid gap-3 min-[610px]:grid-cols-2">
        <label className="block text-sm font-medium">
          {m('bankTopic')}
          <input
            className={fieldClass}
            maxLength={80}
            required
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
          />
        </label>
        <label className="block text-sm font-medium">
          {m('bankFormat')}
          <select
            className={fieldClass}
            value={marks}
            onChange={(event) => setMarks(event.target.value === '15' ? 15 : 10)}
          >
            <option value="10">{m('bankTen')}</option>
            <option value="15">{m('bankFifteen')}</option>
          </select>
        </label>
      </div>
      <div className="grid gap-3 min-[610px]:grid-cols-3">
        <label className="block text-sm font-medium">
          {m('bankPaper')}
          <select
            className={fieldClass}
            value={paper}
            disabled={origin === 'official-pdf'}
            onChange={(event) => setPaper(event.target.value as BankPaper | '')}
          >
            <option value="">{m('bankUnset')}</option>
            {PAPERS.map((id) => (
              <option key={id} value={id}>
                {PAPER_NAMES[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          {m('bankYear')}
          <input
            className={fieldClass}
            type="number"
            min={1979}
            max={2100}
            value={year}
            disabled={origin === 'official-pdf'}
            onChange={(event) => setYear(event.target.value)}
          />
        </label>
        <label className="block text-sm font-medium">
          {m('bankWordLimit')}
          <input
            className={fieldClass}
            type="number"
            min={50}
            max={1000}
            value={limit}
            placeholder={String(printedWords(marks))}
            onChange={(event) => setLimit(event.target.value)}
          />
        </label>
      </div>
      {origin !== 'owner' && (
        <p className="text-sm text-muted">
          {m('bankOriginNote', { origin: m(ORIGIN_KEYS[origin]) })}
        </p>
      )}
      <label className="block text-sm font-medium" hidden={origin !== 'owner'}>
        {m('bankProvenance')}
        <select
          className={fieldClass}
          value={provenance}
          onChange={(event) => {
            setProvenance(
              event.target.value === 'manual-supplied' ? 'manual-supplied' : 'manual-authored'
            )
            setPermission(false)
          }}
        >
          <option value="manual-authored">{m('bankAuthored')}</option>
          <option value="manual-supplied">{m('bankSupplied')}</option>
        </select>
      </label>
      {supplied && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={permission}
            onChange={(event) => setPermission(event.target.checked)}
          />
          {m('bankPermission')}
        </label>
      )}
      <label className="block text-sm font-medium">
        {m('bankAttributionNote')}
        <input
          className={fieldClass}
          maxLength={300}
          value={attribution}
          onChange={(event) => setAttribution(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!allowed}>
          {m('bankSave')}
        </Button>
        <Button type="button" variant="ghost" disabled={disabled} onClick={onCancel}>
          {m('bankCancel')}
        </Button>
      </div>
    </form>
  )
}

export function QuestionBank({
  practiceDisabled,
  onPractice
}: {
  practiceDisabled: boolean
  onPractice: (question: Question) => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_MESSAGES, locale, key, vars)
  const [editor, setEditor] = useState<{ question: Question | null } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Question | null>(null)
  const [items, setItems] = useState<Question[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [draft, setDraft] = useState<Filters>(ALL)
  const [filter, setFilter] = useState<Filters>(ALL)
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<MainsMessageKey | ''>('')

  useEffect(() => {
    let current = true
    void api<QuestionPage>('GET', questionPath(filter))
      .then((page) => {
        if (current) {
          setItems(page.items)
          setNext(page.next_before_id)
          setError('')
        }
      })
      .catch(() => {
        if (current) setError('bankLoadError')
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [filter, reload])

  useEffect(() => onBankChange(() => setReload((value) => value + 1)), [])

  const refresh = (): void => {
    setLoading(true)
    setReload((value) => value + 1)
  }

  const action = async (work: () => Promise<void>, fallback: MainsMessageKey): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409 ? 'bankChanged' : fallback)
    } finally {
      setBusy(false)
    }
  }

  const showAll = (): void => {
    setFilter(ALL)
    setDraft(ALL)
  }

  const save = (entry: Entry): void => {
    if (!editor || busy) return
    const question = editor.question
    void action(async () => {
      if (question)
        await api<Question>('PUT', `${QUESTIONS}/${question.id}`, {
          ...entry,
          revision: question.revision
        })
      else {
        await api<Question>('POST', QUESTIONS, entry)
        showAll()
      }
      setEditor(null)
      refresh()
    }, 'bankSaveError')
  }

  const remove = (): void => {
    if (!confirmDelete || busy) return
    const { id, revision } = confirmDelete
    void action(async () => {
      await api<null>('DELETE', `${QUESTIONS}/${id}?confirm=yes&revision=${revision}`)
      setConfirmDelete(null)
      refresh()
    }, 'bankRemoveError')
  }

  const more = (): void => {
    if (next === null || busy) return
    void action(async () => {
      const page = await api<QuestionPage>('GET', questionPath(filter, next))
      setItems((previous) => [...previous, ...page.items])
      setNext(page.next_before_id)
    }, 'bankOlderError')
  }

  return (
    <Card>
      <h2 className="text-xl font-semibold">{m('bankHeading')}</h2>
      <p className="mt-1 text-sm text-muted">{m('bankIntro')}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (busy) return
            setFilter({ ...draft, topic: draft.topic.trim() })
            refresh()
          }}
        >
          <label className="block text-sm font-medium">
            {m('bankFilterTopic')}
            <input
              className={fieldClass}
              value={draft.topic}
              onChange={(event) => setDraft({ ...draft, topic: event.target.value })}
              placeholder={m('bankAllTopics')}
              maxLength={80}
            />
          </label>
          <label className="block text-sm font-medium">
            {m('bankFilterPaper')}
            <select
              className={fieldClass}
              value={draft.paper}
              onChange={(event) =>
                setDraft({ ...draft, paper: event.target.value as Filters['paper'] })
              }
            >
              <option value="">{m('bankAllPapers')}</option>
              {PAPERS.map((id) => (
                <option key={id} value={id}>
                  {PAPER_NAMES[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {m('bankFilterYear')}
            <input
              className={fieldClass}
              type="number"
              min={1979}
              max={2100}
              placeholder={m('bankAllYears')}
              value={draft.year}
              onChange={(event) => setDraft({ ...draft, year: event.target.value })}
            />
          </label>
          <label className="block text-sm font-medium">
            {m('bankFilterMarks')}
            <select
              className={fieldClass}
              value={draft.marks}
              onChange={(event) =>
                setDraft({ ...draft, marks: event.target.value as Filters['marks'] })
              }
            >
              <option value="">{m('bankBoth')}</option>
              <option value="10">{m('bankOnlyTen')}</option>
              <option value="15">{m('bankOnlyFifteen')}</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            {m('bankFilterOrigin')}
            <select
              className={fieldClass}
              value={draft.origin}
              onChange={(event) =>
                setDraft({ ...draft, origin: event.target.value as Filters['origin'] })
              }
            >
              <option value="">{m('bankAnyOrigin')}</option>
              {Object.entries(ORIGIN_KEYS).map(([id, key]) => (
                <option key={id} value={id}>
                  {m(key)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="secondary" disabled={busy}>
            {m('bankFilter')}
          </Button>
        </form>
        <Button
          type="button"
          disabled={busy || !!editor}
          onClick={() => {
            setConfirmDelete(null)
            setEditor({ question: null })
          }}
        >
          {m('bankAdd')}
        </Button>
      </div>
      <QuestionGenerator
        disabled={busy || !!editor}
        onSaved={() => {
          showAll()
          refresh()
        }}
      />
      <SourceQuestionBuilder
        disabled={busy || !!editor}
        onSaved={() => {
          showAll()
          refresh()
        }}
      />
      {editor && (
        <QuestionEditor
          key={editor.question?.id ?? 'new'}
          question={editor.question}
          disabled={busy}
          onSave={save}
          onCancel={() => setEditor(null)}
        />
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm">
          {m(error)}
        </p>
      )}
      {loading && <p className="mt-3 text-sm text-muted">{m('bankLoading')}</p>}
      {!loading && items.length === 0 && !error && (
        <p className="mt-3 text-sm text-muted">{m('bankEmpty')}</p>
      )}
      {!loading && items.length > 0 && (
        <ul className="mt-3 space-y-2">
          {items.map((question) => (
            <li key={question.id} className="rounded-lg border border-line p-3">
              <p className="text-xs font-medium text-muted [overflow-wrap:anywhere]">
                {[
                  question.paper && PAPER_NAMES[question.paper],
                  question.year,
                  question.topic_title ?? question.topic,
                  m('bankMarks', { marks: question.marks }),
                  m('bankWords', { count: question.word_limit ?? printedWords(question.marks) }),
                  question.origin && question.origin !== 'owner'
                    ? m(ORIGIN_KEYS[question.origin])
                    : question.provenance === 'manual-authored'
                      ? m('bankUserAuthored')
                      : m('bankManualSupplied')
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="my-2 whitespace-pre-wrap break-words text-sm">{question.prompt}</p>
              {question.attribution && (
                <p className="mb-2 whitespace-pre-wrap text-xs text-muted [overflow-wrap:anywhere]">
                  {m('bankAttribution', { text: question.attribution })}
                </p>
              )}
              {question.source_url && (
                <p className="mb-2 text-xs text-muted [overflow-wrap:anywhere]">
                  <a
                    className="underline"
                    href={question.source_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {m('bankOfficialURL')}
                  </a>{' '}
                  {m('bankFileSHA', { digest: question.source_sha256 ?? '' })}
                </p>
              )}
              {confirmDelete?.id === question.id ? (
                <div>
                  <p className="mb-2 text-sm">{m('bankRemoveWarning')}</p>
                  <Button type="button" variant="danger" disabled={busy} onClick={remove}>
                    {m('bankConfirmRemove')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmDelete(null)}
                  >
                    {m('bankKeep')}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={practiceDisabled || busy}
                    onClick={() => onPractice(question)}
                  >
                    {m('bankPractise')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !!editor}
                    onClick={() => {
                      setConfirmDelete(null)
                      setEditor({ question })
                    }}
                  >
                    {m('bankEdit')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !!editor}
                    onClick={() => setConfirmDelete(question)}
                  >
                    {m('bankRemove')}
                  </Button>
                </div>
              )}
              {question.origin === 'official-pdf' &&
                question.paper === 'gs-1' &&
                confirmDelete?.id !== question.id &&
                !editor &&
                !practiceDisabled && <NativeSourceEligibility question={question} />}
              {confirmDelete?.id !== question.id && !editor && (
                <CaSavedSources
                  key={`source:${question.id}:${question.revision}`}
                  questionId={question.id}
                  revision={question.revision}
                  disabled={busy}
                />
              )}
              {confirmDelete?.id !== question.id && (
                <IntroConclusionDrill
                  key={`${question.id}:${question.revision}:${question.prompt}`}
                  questionId={question.id}
                  revision={question.revision}
                  disabled={busy || !!editor}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {!loading && next !== null && (
        <Button type="button" variant="secondary" disabled={busy} className="mt-3" onClick={more}>
          {m('bankOlder')}
        </Button>
      )}
    </Card>
  )
}
