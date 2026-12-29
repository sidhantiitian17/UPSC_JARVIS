import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useId, useState } from 'react'
import { Card } from '../components/ui/card'

const NOTEBOOK_URL = 'https://notebook.google.com/'

export function NotebookLmHandoffCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [acknowledged, setAcknowledged] = useState(false)
  const titleId = useId()
  const privacyId = useId()

  return (
    <Card role="region" aria-labelledby={titleId} className="flex flex-col gap-4">
      <div>
        <h2 id={titleId} className="text-xl font-semibold">
          NotebookLM
        </h2>
        <p className="mt-1 text-sm text-muted">{copy('notebookAbout')}</p>
      </div>

      <p id={privacyId} className="text-sm">
        {copy('notebookPrivacy')}
      </p>

      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>{copy('notebookStepOpen')}</li>
        <li>{copy('notebookStepChoose')}</li>
        <li>{copy('notebookStepAdd')}</li>
      </ol>

      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface-2 p-3 text-sm">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          aria-describedby={privacyId}
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.currentTarget.checked)}
        />
        <span>{copy('notebookConsent')}</span>
      </label>

      {acknowledged && (
        <a
          href={NOTEBOOK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {copy('notebookOpen')}
        </a>
      )}
    </Card>
  )
}
