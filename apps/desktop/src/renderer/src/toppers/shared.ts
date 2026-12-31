import type { components } from '@jarvis/shared'
import { ApiError } from '../api/client'

type Schemas = components['schemas']
export type Status = Schemas['TopperStatus']
export type Topper = Schemas['TopperSummary']
export type TopperDetail = Schemas['TopperDetail']
export type TopperPage = Schemas['TopperPage']
export type TopperCopy = Schemas['PublishedCopy']
export type Matches = Schemas['QuestionMatches']
export type CopyOpen = Schemas['CopyOpen']
export type LinkAnswer = NonNullable<TopperCopy['checked']>

export const base = '/topper-answers'
export const field = 'mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-sm'
export const link =
  'font-medium underline decoration-line underline-offset-4 hover:decoration-current'

const day = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
})
export function date(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : day.format(parsed)
}

export const count = (n: number): string => n.toLocaleString('en-IN')

export function reason(error: unknown, fallback: string): string {
  const detail = error instanceof ApiError && (error.body as { detail?: unknown } | null)?.detail
  return typeof detail === 'string' ? detail : fallback
}

/** A PDF address can name its page. Other sites ignore it, so there the reader only gets the number. */
export function atPage(copy: TopperCopy, page: number | null): string {
  return page && /\.pdf$/i.test(copy.url) ? `${copy.url}#page=${page}` : copy.url
}
