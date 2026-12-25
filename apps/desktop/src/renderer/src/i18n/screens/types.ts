import type { Locale } from '../catalogue'

/** Per-screen authored interface copy. Never pass book, PYQ, or AI text here. */
export type ScreenCatalogue<K extends string = string> = {
  en: Record<K, string>
  hi: Record<K, string>
}

export function formatMessage(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  )
}

export function screenText<K extends string>(
  catalogue: ScreenCatalogue<K>,
  locale: Locale,
  key: K,
  vars?: Record<string, string | number>
): string {
  const table = locale === 'hi' ? catalogue.hi : catalogue.en
  return formatMessage(table[key], vars)
}
