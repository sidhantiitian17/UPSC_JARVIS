import { useId } from 'react'
import {
  useForecastPreviewText,
  type ForecastPreviewText
} from '../i18n/screens/forecast-preview'
import { FORECAST_PAPER_IDS, visibleLeads, type ForecastPreview, type PaperPreview } from './preview-types'

const sourceKinds = ['pyq', 'ncert', 'standardBook', 'currentAffairs'] as const
const methods = ['forecast', 'frequency', 'recency'] as const

function HistoricalResults({
  result,
  targetYear,
  text
}: {
  result: ForecastPreview['backtest']
  targetYear: number
  text: ForecastPreviewText
}): React.JSX.Element {
  if (result.status === 'abstained') return <p>{text(result.reason)}</p>
  const folds = result.folds.filter(
    (fold) => fold.year < targetYear && fold.referenceCount > 0 && methods.every((method) => {
      const { matched, returned } = fold[method]
      return Number.isInteger(matched) && Number.isInteger(returned) &&
        matched >= 0 && matched <= Math.min(returned, fold.referenceCount) && returned <= result.k
    })
  )
  const blocked = result.folds.length - folds.length

  return (
    <>
      {folds.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left text-muted">{text('topK', { k: result.k })}</caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="p-2">{text('foldYear')}</th>
                <th scope="col" className="p-2">{text('observed')}</th>
                <th scope="col" className="p-2">{text('method')}</th>
                <th scope="col" className="p-2">{text('frequency')}</th>
                <th scope="col" className="p-2">{text('recency')}</th>
              </tr>
            </thead>
            <tbody>
              {folds.map((fold) => (
                <tr key={fold.year} className="border-b border-line">
                  <th scope="row" className="p-2 font-medium">{fold.year}</th>
                  <td className="p-2">{fold.referenceCount}</td>
                  {methods.map((method) => (
                    <td key={method} className="p-2">
                      {text('matched', fold[method])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>{text('notEvaluated')}</p>}
      {blocked > 0 && <p role="status">{text('invalidFolds', { count: blocked })}</p>}
      {result.skipped.length > 0 && (
        <>
          <h3 className="font-medium">{text('skipped')}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {result.skipped.map(({ year, reason }) => (
              <li key={year}>{text('skippedFold', { year, reason: text(reason) })}</li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function PracticePreview({ paper, text }: {
  paper: PaperPreview
  text: ForecastPreviewText
}): React.JSX.Element {
  const shortage = paper.sections.reduce((sum, section) => sum + Math.max(0, section.present - section.available), 0)
  return (
    <>
      <p className="font-medium">{text(paper.blueprint)}</p>
      {paper.durationMinutes !== undefined && paper.durationMinutes > 0 && (
        <p className="text-sm text-muted">{text('duration', { minutes: paper.durationMinutes })}</p>
      )}
      {paper.totalAttempts !== undefined && paper.totalMarks !== undefined && (
        <p>{text('totalBlueprint', { attempts: paper.totalAttempts, marks: paper.totalMarks })}</p>
      )}
      <p>{paper.variety.status === 'historyChecked'
        ? text('historyChecked', { count: paper.variety.excludedFamilies })
        : text(paper.variety.status)}</p>
      {shortage > 0 && <p role="status">{text('shortage', { count: shortage })}</p>}
      <ul className="divide-y divide-line border-y border-line">
        {paper.sections.map((section) => (
          <li key={section.id} className="space-y-1 py-3">
            <h3 className="font-medium">{section.title}</h3>
            <p>{text('sectionCounts', {
              available: section.available, present: section.present, attempt: section.attempt
            })}</p>
            {section.maxAttempt !== undefined && section.maxAttempt !== section.attempt && (
              <p>{text('choiceRange', { min: section.attempt, max: section.maxAttempt })}</p>
            )}
            <p className="text-sm text-muted">{text('sectionMarks', { marks: section.marksPerQuestion })}
              {section.wordLimit !== undefined && ` · ${section.wordMin === undefined
                ? text('wordLimit', { count: section.wordLimit })
                : text('wordRange', { min: section.wordMin, max: section.wordLimit })}`}
              {section.wrongMarkFraction !== undefined && section.wrongMarkFraction !== '0' &&
                ` · ${text('wrongFraction', { fraction: section.wrongMarkFraction })}`}
            </p>
            {(section.items ?? []).map((item) => (
              <details key={item.id} className="rounded-md border border-line p-2">
                <summary className="cursor-pointer break-words">{item.stem}</summary>
                <p className="mt-1 text-sm font-medium">{text('unreviewed')}</p>
                {item.options && (
                  <ol className="list-[upper-alpha] space-y-1 pl-5">
                    {item.options.map((option, index) => <li key={index}>{option}</li>)}
                  </ol>
                )}
              </details>
            ))}
          </li>
        ))}
      </ul>
    </>
  )
}

/** Injected view model only. No transport, model requests, persistence, or scoring actions. */
export function ForecastPreviewPanel({ preview }: { preview: ForecastPreview }): React.JSX.Element {
  const text = useForecastPreviewText()
  const id = useId()
  const leads = visibleLeads(preview.leads, preview.cutoff, preview.coverage)
  const paper = preview.paper?.paperId === FORECAST_PAPER_IDS[preview.scope.id] &&
    preview.paper?.subject === preview.scope.subject ? preview.paper : undefined

  return (
    <article aria-labelledby={id} className="flex max-w-5xl flex-col gap-6">
      <header className="space-y-2 border-b border-line pb-4">
        <h1 id={id} className="text-2xl font-semibold">{text('heading', { year: preview.targetYear })}</h1>
        <p className="font-medium">{text(preview.scope.id)}{preview.scope.subject && `: ${preview.scope.subject}`}</p>
        {preview.sourceTrust && <p role="status">{text(
          preview.sourceTrust === 'unavailable' ? 'sourceUnavailable' :
          preview.sourceTrust === 'synthetic_fixture' ? 'syntheticFixture' : 'owner_reviewed_snapshot'
        )}</p>}
        {preview.scope.selectionRequired && <p role="status">{text('selectionRequired')}</p>}
        <p className="max-w-prose text-muted">{text('introduction')}</p>
        <p className="text-sm text-muted">{text('cutoff', { date: preview.cutoff })}</p>
      </header>

      <section className="space-y-3" aria-labelledby={`${id}-coverage`}>
        <h2 id={`${id}-coverage`} className="text-lg font-semibold">{text('coverage')}</h2>
        <p className="text-sm text-muted">{text('coverageNote')}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          {sourceKinds.map((kind) => {
            const row = preview.coverage.find((item) => item.kind === kind)
            return (
              <div key={kind} className="border-l-2 border-line pl-3">
                <dt className="font-medium">{text(kind)}</dt>
                <dd className="text-sm">
                  {text(row?.status ?? 'unknown')}
                  {row && ` · ${row.expected === null
                    ? text('unknownCount', { examined: row.examined })
                    : text('counted', { examined: row.examined, expected: row.expected })}`}
                </dd>
              </div>
            )
          })}
        </dl>
      </section>

      <section className="space-y-3" aria-labelledby={`${id}-leads`}>
        <h2 id={`${id}-leads`} className="text-lg font-semibold">{text('leads')}</h2>
        <p className="text-sm text-muted">{text('notProbability')}</p>
        {leads.status === 'abstained' ? <p role="status">{text(leads.reason)}</p> : (
          <ol className="list-decimal divide-y divide-line border-y border-line pl-6">
            {leads.topics.map((lead) => (
              <li key={lead.id} className="space-y-1 py-3 pl-1">
                <h3 className="break-words font-medium">{lead.title}</h3>
                <p className="text-sm text-muted">{lead.signals.map((signal) => text(signal)).join(' · ')}</p>
                <details>
                  <summary className="cursor-pointer text-sm font-medium">{text('evidence')}</summary>
                  <ul className="mt-1 list-disc space-y-1 break-words pl-5 text-sm">
                    {lead.evidence.map((evidence) => (
                      <li key={evidence.id}>
                        {text(evidence.kind)}: {evidence.title}, {evidence.locator}
                        <span className="block text-muted">{text('sourceDate', {
                          date: evidence.availableOn, version: evidence.sourceVersion
                        })}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="space-y-3" aria-labelledby={`${id}-history`}>
        <h2 id={`${id}-history`} className="text-lg font-semibold">{text('history')}</h2>
        <p className="text-sm text-muted">{text('historyNote')}</p>
        <HistoricalResults result={preview.backtest} targetYear={preview.targetYear} text={text} />
      </section>

      <section className="space-y-3" aria-labelledby={`${id}-practice`}>
        <h2 id={`${id}-practice`} className="text-lg font-semibold">{text('practice')}</h2>
        <p className="text-sm text-muted">{text('practiceNote')}</p>
        {paper ? <PracticePreview paper={paper} text={text} /> : <p>{text('noPaper')}</p>}
      </section>
    </article>
  )
}
