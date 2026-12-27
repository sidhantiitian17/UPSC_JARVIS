import { useBrowserCopy } from '../i18n/screens/browser-lecture'

export function YouTubeHome(): React.JSX.Element {
  const t = useBrowserCopy()
  return <section aria-label={t('jarvisFeed')} />
}
