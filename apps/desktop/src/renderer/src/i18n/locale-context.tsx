import { createContext, useContext, type ReactNode } from 'react'
import { translated, type Locale, type Message } from './catalogue'

const LocaleContext = createContext<Locale>('en')

/** Only a committed, owner-approved preference reaches this presentation context. */
export function LocaleProvider({
  locale,
  children
}: {
  locale: Locale
  children: ReactNode
}): React.JSX.Element {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- typed context hook and provider are paired
export function useLocale(): { locale: Locale; t: (key: Message) => string } {
  const locale = useContext(LocaleContext)
  return { locale, t: (key) => translated(locale, key) }
}
