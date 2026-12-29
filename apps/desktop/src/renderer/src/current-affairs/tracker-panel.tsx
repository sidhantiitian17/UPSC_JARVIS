import { Fragment, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useTrackerTableText, type TrackerNotice } from '../i18n/screens/ca-tracker-table'
import { useGate } from '../gate/gate-host'
import {
  BillObservationForm,
  BillObservationSummary,
  type BillFields,
  type BillObservation
} from './bill-observation'
import {
  StructuredRevisionUse,
  TrackerPassagePicker,
  type Structured,
  type PassageRef,
  type TrackerFields
} from './tracker-structured'

type Schemas = components['schemas']
type Headline = Schemas['CurrentAffairsEntryOut']
type Tracked = Omit<Schemas['TrackedHeadline'], 'structured' | 'bill'> & TrackerFields & BillFields
type TrackEdit = Schemas['TrackerEdit'] & TrackerFields
function normalizeTracked(
  item: Schemas['TrackedHeadline'] & { bill?: Partial<BillObservation> | null }
): Tracked {
  const { bill, structured, ...other } = item
  return {
    ...other,
    bill: bill
      ? {
          name: bill.name ?? null,
          house: bill.house ?? null,
          year: bill.year ?? null,
          stage: bill.stage ?? null,
          checked_on: bill.checked_on ?? null
        }
      : bill,
    structured: structured
      ? {
          name: structured.name ?? null,
          edition: structured.edition ?? null,
          year: structured.year ?? null,
          reporting_body: structured.reporting_body ?? null,
          rank: structured.rank ?? null,
          value: structured.value ?? null,
          units: structured.units ?? null
        }
      : structured
  }
}
type Category = TrackEdit['category']
const PATH = '/current-affairs/tracker'
const categories = ['scheme', 'index', 'report', 'bill', 'other'] as const
const field = 'mt-1 w-full rounded-lg border border-line bg-app-bg p-2 text-sm'
const structuredCategory = (category: Category | ''): boolean =>
  ['scheme', 'index', 'report'].includes(category)
type DetailDraft = Record<keyof Structured, string>
function toDraft(value: Structured | null | undefined): DetailDraft {
  return {
    name: value?.name ?? '',
    edition: value?.edition ?? '',
    year: value?.year?.toString() ?? '',
    reporting_body: value?.reporting_body ?? '',
    rank: value?.rank?.toString() ?? '',
    value: value?.value ?? '',
    units: value?.units ?? ''
  }
}
const intRange = (text: string, min: number, max: number): boolean =>
  text === '' ||
  (/^\d+$/.test(text) &&
    Number.isSafeInteger(Number(text)) &&
    Number(text) >= min &&
    Number(text) <= max)
function validDetails(value: DetailDraft, category: Category | ''): boolean {
  return (
    value.name.trim().length <= 200 &&
    value.edition.trim().length <= 100 &&
    value.reporting_body.trim().length <= 200 &&
    value.units.trim().length <= 40 &&
    intRange(value.year.trim(), 1800, 2100) &&
    intRange(value.rank.trim(), 1, 1000000) &&
    (category === 'index' || !value.rank.trim()) &&
    ((!value.value.trim() && !value.units.trim()) ||
      (/^[+-]?\d{1,12}(?:\.\d{1,6})?$/.test(value.value.trim()) && !!value.units.trim()))
  )
}
function normalizeDetails(value: DetailDraft): Structured {
  return {
    name: value.name.trim() || null,
    edition: value.edition.trim() || null,
    year: value.year.trim() ? Number(value.year) : null,
    reporting_body: value.reporting_body.trim() || null,
    rank: value.rank.trim() ? Number(value.rank) : null,
    value: value.value.trim() || null,
    units: value.units.trim() || null
  }
}
const itemKey = (item: Pick<Headline, 'source_id' | 'url'>): string =>
  `${item.source_id}:${item.url}`
const inIndia = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const sortOptions = [
  'saved',
  'published_desc',
  'published_asc',
  'title',
  'year_desc',
  'rank_asc',
  'reporting_body'
] as const
type SortKey = (typeof sortOptions)[number]
function searchText(item: Tracked): string {
  const d = item.structured
  return [
    item.title,
    item.source_name,
    item.category,
    item.note,
    d?.name,
    d?.edition,
    d?.reporting_body,
    d?.year,
    d?.rank,
    d?.value,
    d?.units,
    item.bill?.name,
    item.bill?.stage
  ]
    .filter((value) => value !== null && value !== undefined)
    .join(' ')
    .toLowerCase()
}
function compareTracked(sort: SortKey): (a: Tracked, b: Tracked) => number {
  const text = (value: string | null | undefined): string => value?.toLowerCase() ?? ''
  const last = (value: number | null | undefined, fallback: number): number => value ?? fallback
  return (a, b) => {
    switch (sort) {
      case 'published_desc':
        return b.published_at.localeCompare(a.published_at)
      case 'published_asc':
        return a.published_at.localeCompare(b.published_at)
      case 'title':
        return text(a.title).localeCompare(text(b.title))
      case 'year_desc':
        return last(b.structured?.year, -Infinity) - last(a.structured?.year, -Infinity)
      case 'rank_asc':
        return last(a.structured?.rank, Infinity) - last(b.structured?.rank, Infinity)
      case 'reporting_body': {
        const left = text(a.structured?.reporting_body)
        const right = text(b.structured?.reporting_body)
        if (!left || !right) return left ? -1 : right ? 1 : 0
        return left.localeCompare(right)
      }
      default:
        return 0
    }
  }
}

function TrackerForm({
  entry,
  previous,
  busy,
  save
}: {
  entry: Headline
  previous: Tracked | undefined
  busy: boolean
  save: (body: TrackEdit) => void
}): React.JSX.Element {
  const t = useTrackerTableText()
  const [category, setCategory] = useState<Category | ''>(previous?.category ?? '')
  const [note, setNote] = useState(previous?.note ?? '')
  const [reviewOn, setReviewOn] = useState(previous?.review_on ?? '')
  const [details, setDetails] = useState(() => toDraft(previous?.structured))
  const [detailTouched, setDetailTouched] = useState(false)
  const [clearDetails, setClearDetails] = useState(false)
  const [detailOpen, setDetailOpen] = useState(!!previous?.structured)
  const [attachment, setAttachment] = useState<PassageRef | undefined>(undefined)
  const [clearPassage, setClearPassage] = useState(false)
  const [sourceBusy, setSourceBusy] = useState(false)
  const structure = clearDetails ? null : detailTouched ? normalizeDetails(details) : undefined
  const source = clearPassage ? null : attachment
  const currentStructure = structure === undefined ? previous?.structured : structure
  const currentSource = source === undefined ? previous?.passage_ref : source
  const capable = structuredCategory(category)
  const compatible = capable
    ? !currentStructure || category === 'index' || currentStructure.rank === null
    : !currentStructure && !currentSource
  const formValid =
    !!category &&
    compatible &&
    (!detailTouched || clearDetails || validDetails(details, category)) &&
    !sourceBusy
  function updateDetail(key: keyof Structured, value: string): void {
    setDetails((old) => ({ ...old, [key]: value }))
    setDetailTouched(true)
    setClearDetails(false)
  }
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (category && !busy && formValid)
          save({
            source_id: entry.source_id,
            url: entry.url,
            category,
            note,
            review_on: reviewOn || null,
            record_id: previous?.record_id ?? null,
            revision: previous?.revision ?? null,
            confirm: true,
            ...(structure === undefined ? {} : { structured: structure }),
            ...(source === undefined ? {} : { passage_ref: source })
          })
      }}
    >
      <label className="block text-sm">
        {t('category')}
        <select
          className={field}
          required
          disabled={busy || sourceBusy}
          value={category}
          onChange={(event) => {
            const value = categories.find((option) => option === event.currentTarget.value)
            setCategory(value ?? '')
          }}
        >
          <option value="">{t('chooseCategory')}</option>
          {categories.map((name) => (
            <option key={name} value={name}>
              {t(name)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        {t('revisitDate')}
        <input
          className={field}
          type="date"
          value={reviewOn}
          onChange={(event) => setReviewOn(event.currentTarget.value)}
        />
      </label>
      <label className="block text-sm">
        {t('note')}
        <textarea
          className={field}
          rows={2}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
      </label>
      {capable && (
        <section
          className="space-y-2 rounded border border-line p-2"
          aria-label={t('detailsRegion')}
        >
          <Button
            type="button"
            variant="secondary"
            disabled={busy || sourceBusy}
            aria-expanded={detailOpen}
            onClick={() => setDetailOpen(!detailOpen)}
          >
            {t(detailOpen ? 'hideDetails' : 'addDetails')}
          </Button>
          {detailOpen && !clearDetails && (
            <>
              <p className="text-xs text-muted">{t('detailsHelp')}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="text-sm">
                  {t('optionalName')}
                  <input
                    className={field}
                    value={details.name}
                    maxLength={200}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('name', event.target.value)}
                  />
                </label>
                <label className="text-sm">
                  {t('optionalEdition')}
                  <input
                    className={field}
                    value={details.edition}
                    maxLength={100}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('edition', event.target.value)}
                  />
                </label>
                <label className="text-sm">
                  {t('optionalYear')}
                  <input
                    className={field}
                    type="number"
                    min={1800}
                    max={2100}
                    step={1}
                    value={details.year}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('year', event.target.value)}
                  />
                </label>
                <label className="text-sm">
                  {t('optionalBody')}
                  <input
                    className={field}
                    value={details.reporting_body}
                    maxLength={200}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('reporting_body', event.target.value)}
                  />
                </label>
                {(category === 'index' || details.rank) && (
                  <label className="text-sm">
                    {t('optionalRank')}
                    <input
                      className={field}
                      type="number"
                      min={1}
                      max={1000000}
                      step={1}
                      value={details.rank}
                      disabled={busy || sourceBusy}
                      onChange={(event) => updateDetail('rank', event.target.value)}
                    />
                  </label>
                )}
                <label className="text-sm">
                  {t('optionalValue')}
                  <input
                    className={field}
                    inputMode="decimal"
                    maxLength={20}
                    value={details.value}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('value', event.target.value)}
                  />
                </label>
                <label className="text-sm">
                  {t('optionalUnits')}
                  <input
                    className={field}
                    maxLength={40}
                    value={details.units}
                    disabled={busy || sourceBusy}
                    onChange={(event) => updateDetail('units', event.target.value)}
                  />
                </label>
              </div>
              {!validDetails(details, category) && (
                <p className="text-xs text-muted">{t('invalidDetails')}</p>
              )}
            </>
          )}
        </section>
      )}
      {(!!previous?.structured || detailTouched) && (
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={clearDetails}
            disabled={busy || sourceBusy}
            onChange={(event) => setClearDetails(event.target.checked)}
          />
          {t('clearDetails')}
        </label>
      )}
      {capable && !clearPassage && (
        <TrackerPassagePicker
          sourceId={entry.source_id}
          url={entry.url}
          disabled={busy}
          onBusy={setSourceBusy}
          onAttach={(value) => {
            setAttachment(value)
          }}
        />
      )}
      {(!!previous?.passage_ref || !!attachment || clearPassage) && (
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={clearPassage}
            disabled={busy || sourceBusy}
            onChange={(event) => {
              setClearPassage(event.target.checked)
              setAttachment(undefined)
            }}
          />
          {t('clearPassage')}
        </label>
      )}
      {!compatible && (
        <p role="alert" className="text-sm">
          {t('incompatible')}
        </p>
      )}
      <Button type="submit" disabled={busy || !formValid}>
        {t('save')}
      </Button>
    </form>
  )
}

export function TrackerPanel({ entries }: { entries: readonly Headline[] }): React.JSX.Element {
  const t = useTrackerTableText()
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <Card role="region" aria-label={t('tracker')}>
        <p>{t('privacy')}</p>
      </Card>
    )
  return <TrackerPanelCurrent key={privacyRevision} entries={entries} />
}

function TrackerPanelCurrent({ entries }: { entries: readonly Headline[] }): React.JSX.Element {
  const t = useTrackerTableText()
  const [items, setItems] = useState<Tracked[]>([])
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('saved')
  const [confirm, setConfirm] = useState('')
  const [reload, setReload] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TrackerNotice | null>(null)
  const options = new Map([...entries, ...items].map((item) => [itemKey(item), item]))
  const entry = options.get(selected)
  const previous = items.find((item) => itemKey(item) === selected)
  const query = search.trim().toLowerCase()
  const shown = items
    .filter((item) => !filter || item.category === filter)
    .filter((item) => !query || searchText(item).includes(query))
    .sort(compareTracked(sort))

  useEffect(() => {
    let current = true
    void api<Schemas['TrackerOut']>('GET', PATH)
      .then((response) => {
        if (current) {
          setItems(response.items.map(normalizeTracked))
          setLoaded(true)
          setStale(false)
          setError(null)
        }
      })
      .catch(() => {
        if (current) setError({ key: 'loadError' })
      })
    return () => {
      current = false
    }
  }, [reload])

  async function action(request: () => Promise<void>): Promise<void> {
    if (busy || stale) return
    setBusy(true)
    setError(null)
    try {
      await request()
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setStale(true)
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : { key: 'changeError' })
    } finally {
      setBusy(false)
    }
  }

  const save = (body: TrackEdit): void => {
    void action(async () => {
      const next = normalizeTracked(await api<Schemas['TrackedHeadline']>('PUT', PATH, body))
      setItems((old) => [...old.filter((value) => itemKey(value) !== itemKey(next)), next])
      setFilter('')
      setConfirm('')
    })
  }

  const remove = (item: Tracked): void => {
    void action(async () => {
      await api<null>('DELETE', PATH, {
        source_id: item.source_id,
        url: item.url,
        record_id: item.record_id,
        revision: item.revision,
        confirm: true
      })
      const key = itemKey(item)
      setItems((old) => old.filter((value) => itemKey(value) !== key))
      setSelected((old) => (old === key ? '' : old))
      setConfirm('')
    })
  }

  return (
    <Card role="region" aria-label={t('tracker')}>
      <h2 className="text-lg font-semibold">{t('tracker')}</h2>
      <p className="mt-1 text-sm text-muted">{t('intro')}</p>
      {error && (
        <div className="mt-3">
          <p className="text-sm text-danger" role="alert">
            {typeof error === 'string' ? error : t(error.key)}
          </p>
          <Button
            variant="ghost"
            type="button"
            disabled={busy}
            onClick={() => setReload((value) => value + 1)}
          >
            {t('reload')}
          </Button>
        </div>
      )}
      {loaded && (
        <div className="mt-3 grid items-start gap-4 lg:grid-cols-2">
          <div>
            <label className="block text-sm">
              {t('track')}
              <select
                className={field}
                value={selected}
                disabled={busy || stale}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                <option value="">{t('choose')}</option>
                {[...options].map(([key, option]) => (
                  <option value={key} key={key}>
                    {option.title} · {option.source_name}
                  </option>
                ))}
              </select>
            </label>
            {entry && !previous?.bill && (
              <TrackerForm
                key={`${selected}-${previous?.record_id ?? 'new'}-${previous?.revision ?? 0}`}
                entry={entry}
                previous={previous}
                busy={busy || stale}
                save={save}
              />
            )}
            {entry && (!previous || previous.category === 'bill') && (
              <BillObservationForm
                key={`${selected}-bill-${previous?.record_id ?? 'new'}-${previous?.revision ?? 0}`}
                entry={entry}
                previous={previous}
                disabled={busy || stale}
                onChanged={() => setReload((value) => value + 1)}
              />
            )}
          </div>
          <div>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block text-sm">
                {t('filter')}
                <select
                  className={field}
                  value={filter}
                  onChange={(event) => setFilter(event.currentTarget.value)}
                >
                  <option value="">{t('all')}</option>
                  {categories.map((name) => (
                    <option key={name} value={name}>
                      {t(name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                {t('search')}
                <input
                  className={field}
                  type="search"
                  value={search}
                  placeholder={t('placeholder')}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                />
              </label>
              <label className="block text-sm">
                {t('sort')}
                <select
                  className={field}
                  value={sort}
                  onChange={(event) => {
                    const value = sortOptions.find((key) => key === event.currentTarget.value)
                    if (value) setSort(value)
                  }}
                >
                  {sortOptions.map((key) => (
                    <option key={key} value={key}>
                      {t(key)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {shown.length === 0 && <p className="mt-3 text-sm text-muted">{t('empty')}</p>}
            {shown.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table aria-label={t('table')} className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line">
                      {(
                        [
                          'headline',
                          'categoryColumn',
                          'name',
                          'edition',
                          'body',
                          'year',
                          'rank',
                          'value',
                          'revisit',
                          'actions'
                        ] as const
                      ).map((heading) => (
                        <th key={t(heading)} scope="col" className="p-2 font-semibold">
                          {t(heading)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((item) => {
                      const key = itemKey(item)
                      const details = item.structured
                      const cell = 'border-b border-line p-2 align-top break-words'
                      return (
                        <Fragment key={key}>
                          <tr>
                            <td className={cell}>
                              <a
                                className="break-words font-medium underline underline-offset-4"
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {item.title}
                              </a>
                              <p className="mt-1 text-muted">
                                {item.source_name} · {inIndia.format(new Date(item.published_at))}
                              </p>
                            </td>
                            <td className={cell}>
                              {t('ownerCategory', {
                                category: categories.includes(item.category)
                                  ? t(item.category)
                                  : item.category
                              })}
                            </td>
                            <td className={cell}>{details?.name ?? t('unknown')}</td>
                            <td className={cell}>{details?.edition ?? t('unknown')}</td>
                            <td className={cell}>{details?.reporting_body ?? t('unknown')}</td>
                            <td className={cell}>{details?.year ?? t('unknown')}</td>
                            <td className={cell}>
                              {item.category === 'index'
                                ? (details?.rank ?? t('unknown'))
                                : t('unknown')}
                            </td>
                            <td className={cell}>
                              {details?.value == null
                                ? t('unknown')
                                : `${details.value} ${details.units ?? ''}`.trim()}
                            </td>
                            <td className={cell}>
                              {item.review_on
                                ? t(item.due ? 'revisitDue' : 'revisitOn', { day: item.review_on })
                                : t('unknown')}
                            </td>
                            <td className={cell}>
                              <div className="flex flex-wrap gap-2">
                                {confirm === key ? (
                                  <>
                                    <Button
                                      type="button"
                                      variant="danger"
                                      disabled={busy || stale}
                                      onClick={() => remove(item)}
                                    >
                                      {t('delete')}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={busy || stale}
                                      onClick={() => setConfirm('')}
                                    >
                                      {t('keep')}
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      disabled={busy || stale}
                                      onClick={() => setSelected(key)}
                                    >
                                      {t('edit')}
                                    </Button>
                                    {!item.bill && (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        disabled={busy || stale}
                                        onClick={() => setConfirm(key)}
                                      >
                                        {t('remove')}
                                      </Button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                          <tr>
                            <td className={cell} colSpan={10}>
                              {item.note && (
                                <p className="my-2 whitespace-pre-wrap break-words text-sm">
                                  {item.note}
                                </p>
                              )}
                              {structuredCategory(item.category) && (
                                <div className="mt-2 space-y-2">
                                  <p className="text-xs text-muted">{t('detailsDisclaimer')}</p>
                                  {!item.structured && (
                                    <p className="text-xs text-muted">{t('noDetails')}</p>
                                  )}
                                  <StructuredRevisionUse
                                    key={`${item.record_id}:${item.revision}:${reload}`}
                                    item={item}
                                    disabled={busy || stale}
                                  />
                                </div>
                              )}
                              {item.category === 'bill' && (
                                <BillObservationSummary
                                  key={`${item.record_id}:${item.revision}:${reload}`}
                                  item={item}
                                />
                              )}
                            </td>
                          </tr>
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}
