import type { LibraryDocument } from '../api/client'
import type { BookTopic } from '../api/library-folder'
import { useLocale } from '../i18n/locale-context'
import { LIBRARY_MESSAGES } from '../i18n/screens/library'
import { screenText } from '../i18n/screens/types'

const SOURCE_LIMIT = 3

/** Document IDs identify unique imported byte editions; duplicate imports reuse the same ID. */
export function SourceBudget({
  documents,
  topics
}: {
  documents: LibraryDocument[]
  topics: BookTopic[]
}): React.JSX.Element {
  const { locale } = useLocale()
  const currentIds = new Set(documents.map((doc) => doc.id))
  const byTopic = new Map<string, { title: string; editions: Set<number> }>()
  for (const { document_id, node_id, title, state } of topics) {
    if (state !== 'accepted' || !currentIds.has(document_id)) continue
    const sources = byTopic.get(node_id) ?? { title, editions: new Set<number>() }
    sources.editions.add(document_id)
    byTopic.set(node_id, sources)
  }
  const warnings = [...byTopic].filter(([, sources]) => sources.editions.size > SOURCE_LIMIT)
  return (
    <div aria-live="polite" className={warnings.length === 0 ? 'sr-only' : undefined}>
      {warnings.length > 0 && (
        <aside
          aria-label={screenText(LIBRARY_MESSAGES, locale, 'sourceBudgetHeading')}
          className="rounded-lg border border-warning p-3 text-sm wrap-anywhere"
        >
          <h2 className="font-semibold">
            {screenText(LIBRARY_MESSAGES, locale, 'sourceBudgetHeading')}
          </h2>
          <ul className="mt-1 space-y-1">
            {warnings.map(([id, { title, editions }]) => (
              <li key={id}>
                {screenText(LIBRARY_MESSAGES, locale, 'sourceBudgetNotice', {
                  title,
                  count: editions.size,
                  limit: SOURCE_LIMIT
                })}
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  )
}
