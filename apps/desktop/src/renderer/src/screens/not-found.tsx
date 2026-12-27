import { useLocale } from '../i18n/locale-context'
import { NOT_FOUND_MESSAGES } from '../i18n/screens/not-found'
import { screenText } from '../i18n/screens/types'

export function NotFound(): React.JSX.Element {
  const { locale } = useLocale()
  return (
    <section lang={locale} className="flex flex-col gap-2">
      <h1 className="text-3xl font-semibold">
        {screenText(NOT_FOUND_MESSAGES, locale, 'heading')}
      </h1>
      <p className="text-muted">{screenText(NOT_FOUND_MESSAGES, locale, 'guidance')}</p>
    </section>
  )
}
