import { useEffect, useRef, useState } from 'react'
import { api, listChunks, listDocuments, type ChunkInfo, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useLocale } from '../i18n/locale-context'
import { OPINIONS_MESSAGES, type OpinionsMessageKey } from '../i18n/screens/opinions'
import { screenText } from '../i18n/screens/types'
import type { CheckedPassage } from '../reader/checked-source'

const PATH = '/opinions'
const fields = ['issue', 'pro', 'con', 'tradeoff', 'conclusion'] as const
type Field = (typeof fields)[number]
type Notes = Record<Field, string>
type Source = Pick<CheckedPassage, 'document_id' | 'chunk_id' | 'source_digest'>
type SourceAction = 'keep' | 'attach' | 'clear'
type Summary = {
  id: string
  issue: string
  revision: string
  source_status: 'none' | 'pending-check'
}
type Detail = Summary & Notes & { source: Source | null }
type Review = {
  status: 'none' | 'pending-check' | 'verified-local-edition'
  passage: CheckedPassage | null
}
const empty: Notes = { issue: '', pro: '', con: '', tradeoff: '', conclusion: '' }
const LABEL_KEYS: Record<Field, OpinionsMessageKey> = {
  issue: 'fieldIssue',
  pro: 'fieldPro',
  con: 'fieldCon',
  tradeoff: 'fieldTradeoff',
  conclusion: 'fieldConclusion'
}
const fieldClass = 'mt-1 block w-full rounded border border-line bg-surface p-2 text-sm'
const sha = /^[a-f0-9]{64}$/
const validRef = (source: Source): boolean =>
  !!source &&
  Number.isSafeInteger(source.document_id) &&
  source.document_id > 0 &&
  Number.isSafeInteger(source.chunk_id) &&
  source.chunk_id > 0 &&
  typeof source.source_digest === 'string' &&
  sha.test(source.source_digest)
function sameRef(a: Source, b: Source): boolean {
  return (
    a.document_id === b.document_id &&
    a.chunk_id === b.chunk_id &&
    a.source_digest === b.source_digest
  )
}
function validPassage(p: CheckedPassage): boolean {
  return (
    validRef(p) &&
    Number.isSafeInteger(p.page) &&
    p.page > 0 &&
    typeof p.book_sha256 === 'string' &&
    sha.test(p.book_sha256) &&
    typeof p.quote === 'string' &&
    !!p.quote.trim() &&
    p.quote.length <= 1800
  )
}
function validSummary(s: Summary): boolean {
  return (
    !!s &&
    /^[a-f0-9]{32}$/.test(s.id) &&
    sha.test(s.revision) &&
    typeof s.issue === 'string' &&
    !!s.issue.trim() &&
    s.issue.length <= 200 &&
    (s.source_status === 'none' || s.source_status === 'pending-check')
  )
}
function validDetail(d: Detail): boolean {
  return (
    validSummary(d) &&
    fields.every(
      (f) =>
        typeof d[f] === 'string' && !!d[f].trim() && d[f].length <= (f === 'issue' ? 200 : 1200)
    ) &&
    (d.source === null
      ? d.source_status === 'none'
      : d.source_status === 'pending-check' && validRef(d.source))
  )
}

function SourceEvidence({
  passage,
  evidenceMeta
}: {
  passage: CheckedPassage
  evidenceMeta: string
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted">{evidenceMeta}</p>
      <code className="block break-all text-xs text-muted">{passage.source_digest}</code>
      <blockquote className="whitespace-pre-wrap break-words text-sm">{passage.quote}</blockquote>
    </div>
  )
}

export function OpinionBank(): React.JSX.Element {
  const { locale } = useLocale()
  const to = (key: OpinionsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(OPINIONS_MESSAGES, locale, key, vars)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Summary[]>([])
  const [editor, setEditor] = useState(false)
  const [current, setCurrent] = useState<Detail | null>(null)
  const [notes, setNotes] = useState<Notes>(empty)
  const [confirmed, setConfirmed] = useState(false)
  const [remove, setRemove] = useState(false)
  const [sourceAction, setSourceAction] = useState<SourceAction>('keep')
  const [chosen, setChosen] = useState<CheckedPassage | null>(null)
  const [reviewed, setReviewed] = useState<Review | null>(null)
  const [chooseSource, setChooseSource] = useState(false)
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [doc, setDoc] = useState(0)
  const [page, setPage] = useState('1')
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const run = async (action: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++generation.current
    const alive = (): boolean => generation.current === id
    setBusy(true)
    setMessage('')
    try {
      await action(alive)
    } catch {
      if (alive()) {
        setConfirmed(false)
        setReviewed(null)
        setMessage(to('errorVerify'))
      }
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  const reload = async (alive: () => boolean): Promise<void> => {
    const data = await api<Summary[]>('GET', PATH)
    if (!Array.isArray(data) || data.length > 128 || !data.every(validSummary))
      throw Error('Invalid bank')
    if (alive()) setItems(data)
  }
  const resetSource = (): void => {
    setSourceAction('keep')
    setChosen(null)
    setReviewed(null)
    setChooseSource(false)
    setDocs([])
    setDoc(0)
    setPage('1')
    setChunks([])
  }
  const edit = (entry: Detail | null): void => {
    setCurrent(entry)
    setEditor(true)
    setConfirmed(false)
    setRemove(false)
    resetSource()
    setNotes(
      entry
        ? {
            issue: entry.issue,
            pro: entry.pro,
            con: entry.con,
            tradeoff: entry.tradeoff,
            conclusion: entry.conclusion
          }
        : { ...empty }
    )
  }
  const closeEditor = (): void => {
    setEditor(false)
    setCurrent(null)
    setNotes({ ...empty })
    setConfirmed(false)
    setRemove(false)
    resetSource()
  }
  const save = (): void => {
    if (
      !confirmed ||
      fields.some((field) => !notes[field].trim()) ||
      (sourceAction === 'attach' && !chosen)
    )
      return
    const before = current
    const source =
      chosen && sourceAction === 'attach'
        ? {
            document_id: chosen.document_id,
            chunk_id: chosen.chunk_id,
            source_digest: chosen.source_digest
          }
        : null
    const text = Object.fromEntries(fields.map((field) => [field, notes[field].trim()]))
    void run(async (alive) => {
      const body = before
        ? {
            ...text,
            confirmed: true,
            expected_revision: before.revision,
            source_action: sourceAction,
            source
          }
        : { ...text, confirmed: true, source }
      const result = await api<Detail>(
        before ? 'PUT' : 'POST',
        before ? PATH + '/' + before.id : PATH,
        body
      )
      if (!alive()) return
      const expectedSource = sourceAction === 'keep' ? (before?.source ?? null) : source
      if (
        !validDetail(result) ||
        fields.some((field) => result[field] !== text[field]) ||
        (before && (result.id !== before.id || result.revision === before.revision)) ||
        (expectedSource
          ? !result.source || !sameRef(expectedSource, result.source)
          : result.source !== null)
      )
        throw Error('Wrong receipt')
      closeEditor()
      await reload(alive)
      if (alive()) setMessage(to('savedNotice'))
    })
  }
  return (
    <Card role="region" aria-label={to('regionAria')} className="space-y-3">
      <h2 className="text-xl font-semibold">{to('heading')}</h2>
      <p className="text-sm text-muted">{to('intro')}</p>
      {!open ? (
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            setOpen(true)
            void run(reload)
          }}
        >
          {to('openButton')}
        </Button>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap">
            <Button type="button" disabled={busy || editor} onClick={() => edit(null)}>
              {to('newButton')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || editor}
              onClick={() => void run(reload)}
            >
              {to('reloadButton')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy || editor}
              onClick={() => {
                setItems([])
                setOpen(false)
                setMessage('')
              }}
            >
              {to('closeButton')}
            </Button>
          </div>
          {!editor && (
            <ul className="space-y-2">
              {items.map((item) => (
                <li key={item.id} className="rounded border border-line p-2">
                  <p className="break-words">{item.issue}</p>
                  <p className="text-xs text-muted">
                    {item.source_status === 'pending-check'
                      ? to('sourceNeedsCheck')
                      : to('noAttachedSource')}
                  </p>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async (alive) => {
                        const found = await api<Detail>('GET', PATH + '/' + item.id)
                        if (
                          !validDetail(found) ||
                          found.id !== item.id ||
                          found.revision !== item.revision
                        )
                          throw Error('Opinion changed')
                        if (alive()) edit(found)
                      })
                    }
                  >
                    {to('openOpinion', { issue: item.issue })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {editor && (
            <fieldset disabled={busy} className="space-y-3">
              <legend className="font-medium">
                {current ? to('editorReview') : to('editorNew')}
              </legend>
              {fields.map((field) => (
                <label key={field} className="block text-sm">
                  {to(LABEL_KEYS[field])}
                  <textarea
                    className={fieldClass}
                    rows={field === 'issue' ? 2 : 4}
                    maxLength={field === 'issue' ? 200 : 1200}
                    value={notes[field]}
                    onChange={(event) => {
                      setNotes((previous) => ({ ...previous, [field]: event.target.value }))
                      setConfirmed(false)
                    }}
                  />
                </label>
              ))}
              {current?.source && sourceAction === 'keep' && (
                <div className="space-y-2 rounded border border-line p-2">
                  <p className="text-sm">{to('sourcePendingNote')}</p>
                  <Button
                    type="button"
                    onClick={() =>
                      void run(async (alive) => {
                        const result = await api<Review>(
                          'POST',
                          PATH + '/' + current.id + '/source-review',
                          { expected_revision: current.revision, confirmed: true }
                        )
                        if (result.status === 'verified-local-edition') {
                          if (
                            !result.passage ||
                            !validPassage(result.passage) ||
                            !sameRef(result.passage, current.source!)
                          )
                            throw Error('Source mismatch')
                        } else if (result.status !== 'pending-check' || result.passage !== null)
                          throw Error('Invalid source status')
                        if (alive()) setReviewed(result)
                      })
                    }
                  >
                    {to('recheckSource')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setSourceAction('clear')
                      setReviewed(null)
                      setConfirmed(false)
                    }}
                  >
                    {to('detachSource')}
                  </Button>
                  {reviewed?.status === 'verified-local-edition' && reviewed.passage && (
                    <SourceEvidence
                      passage={reviewed.passage}
                      evidenceMeta={to('evidenceMeta', {
                        documentId: reviewed.passage.document_id,
                        page: reviewed.passage.page,
                        chunkId: reviewed.passage.chunk_id
                      })}
                    />
                  )}
                  {reviewed?.status === 'pending-check' && (
                    <p className="text-sm">{to('sourceUnverified')}</p>
                  )}
                </div>
              )}
              {sourceAction === 'clear' && (
                <p className="text-sm">{to('sourceWillDetach')}</p>
              )}
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setChooseSource(true)
                  setConfirmed(false)
                  void run(async (alive) => {
                    const found = await listDocuments()
                    if (alive()) setDocs(found)
                  })
                }}
              >
                {to('chooseSourceButton')}
              </Button>
              {chooseSource && (
                <div className="space-y-2 rounded border border-line p-2">
                  <label className="block text-sm">
                    {to('sourcePdfLabel')}
                    <select
                      className={fieldClass}
                      value={doc}
                      onChange={(event) => {
                        setDoc(Number(event.target.value))
                        setChunks([])
                        setPage('1')
                        setChosen(null)
                        setSourceAction('keep')
                        setConfirmed(false)
                      }}
                    >
                      <option value={0}>{to('chooseLocalPdf')}</option>
                      {docs.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm">
                    {to('sourcePageLabel')}
                    <input
                      className={fieldClass}
                      type="number"
                      min={1}
                      value={page}
                      onChange={(event) => {
                        setPage(event.target.value)
                        setChunks([])
                        setChosen(null)
                        setSourceAction('keep')
                        setConfirmed(false)
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={
                      !doc ||
                      !/^[1-9][0-9]*$/.test(page) ||
                      Number(page) > (docs.find((item) => item.id === doc)?.page_count ?? 0)
                    }
                    onClick={() =>
                      void run(async (alive) => {
                        const found = await listChunks(doc, Number(page))
                        if (alive()) setChunks(found)
                      })
                    }
                  >
                    Load source candidates
                  </Button>
                  {chunks.map((chunk) => (
                    <div key={chunk.id} className="text-sm">
                      <p className="text-xs text-muted">Indexed candidate (not yet verified)</p>
                      <p className="whitespace-pre-wrap break-words">{chunk.text}</p>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          void run(async (alive) => {
                            const result = await api<CheckedPassage>(
                              'POST',
                              PATH + '/source-preview',
                              { document_id: doc, chunk_id: chunk.id }
                            )
                            if (
                              !validPassage(result) ||
                              result.document_id !== doc ||
                              result.chunk_id !== chunk.id ||
                              result.page !== Number(page) ||
                              result.quote !== chunk.text
                            )
                              throw Error('Source mismatch')
                            if (alive()) {
                              setChosen(result)
                              setSourceAction('attach')
                              setReviewed(null)
                              setConfirmed(false)
                            }
                          })
                        }
                      >
                        Verify opinion paragraph {chunk.ordinal + 1}
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setChooseSource(false)
                      setChosen(null)
                      setSourceAction('keep')
                      setConfirmed(false)
                    }}
                  >
                    Cancel source choice
                  </Button>
                </div>
              )}
              {sourceAction === 'attach' && chosen && (
                <SourceEvidence
                  passage={chosen}
                  evidenceMeta={to('evidenceMeta', {
                    documentId: chosen.document_id,
                    page: chosen.page,
                    chunkId: chosen.chunk_id
                  })}
                />
              )}
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                I confirm saving my own private reasoning and any selected authorized local source.
              </label>
              <Button
                type="button"
                disabled={
                  !confirmed ||
                  fields.some((field) => !notes[field].trim()) ||
                  (sourceAction === 'attach' && !chosen)
                }
                onClick={save}
              >
                Save private opinion
              </Button>
              {current &&
                (remove ? (
                  <>
                    <p className="text-sm">Delete this opinion and source locator, not the PDF?</p>
                    <Button
                      type="button"
                      variant="danger"
                      onClick={() =>
                        void run(async (alive) => {
                          await api('DELETE', PATH + '/' + current.id, {
                            expected_revision: current.revision,
                            confirmed: true
                          })
                          if (alive()) {
                            closeEditor()
                            await reload(alive)
                            setMessage('Private opinion removed.')
                          }
                        })
                      }
                    >
                      Confirm delete opinion
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setRemove(false)}>
                      Keep opinion
                    </Button>
                  </>
                ) : (
                  <Button type="button" variant="ghost" onClick={() => setRemove(true)}>
                    Delete private opinion
                  </Button>
                ))}
              <Button type="button" variant="ghost" onClick={closeEditor}>
                Discard editor changes
              </Button>
            </fieldset>
          )}
        </>
      )}
      {busy && <p role="status">Checking local opinion bank…</p>}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </Card>
  )
}
