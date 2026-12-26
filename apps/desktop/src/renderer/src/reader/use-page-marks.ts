import { useCallback, useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import { READER_MARKS_MESSAGES, type ReaderMarksMessageKey } from '../i18n/screens/reader-marks'
import { screenText } from '../i18n/screens/types'
import type { PickedText } from './text-marks'

type Schemas = components['schemas']
export type PageMarks = Schemas['PageMarks']
export type ReaderHighlight = Schemas['ReaderHighlight']

const marksUrl = (documentId: number): string => `/reader-marks/documents/${documentId}`

type MarkMessage =
  { raw: string } | { copy: ReaderMarksMessageKey; vars?: Record<string, string | number> }
function reason(error: unknown, fallback: ReaderMarksMessageKey): MarkMessage {
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? { raw: detail } : { copy: fallback }
}

const CHANGED = 'jarvis-paragraph-notes-changed'

/** Paragraph notes are saved in another panel; the open page and the vault note follow. */
export function paragraphNotesChanged(documentId: number): void {
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: documentId }))
}

export const saveMarksToVault = (documentId: number): Promise<Schemas['HighlightsVault']> =>
  api('POST', `${marksUrl(documentId)}/vault`)

export type PageMarksApi = {
  marks: PageMarks | null
  /** Last problem or result to tell the owner. */
  message: string
  add: (picked: PickedText, note: string) => Promise<boolean>
  editNote: (highlight: ReaderHighlight, note: string) => Promise<boolean>
  remove: (highlight: ReaderHighlight) => Promise<boolean>
  toVault: () => Promise<void>
}

/** The highlights and paragraph notes of the page that is open. Without `bookSha256` there are none. */
export function usePageMarks(
  documentId: number,
  page: number,
  bookSha256: string | undefined,
  onChanged: () => void
): PageMarksApi {
  const { locale } = useLocale()
  const key = `${documentId}:${page}:${bookSha256 ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; marks: PageMarks } | null>(null)
  const [said, setSaid] = useState<{ key: string; text: MarkMessage }>({ key, text: { raw: '' } })
  const [reload, setReload] = useState(0)
  const current = useRef(key)
  const changed = useRef(onChanged)
  useEffect(() => {
    current.current = key
    changed.current = onChanged
  })

  useEffect(() => {
    if (!bookSha256) return
    let alive = true
    api<PageMarks>('GET', `${marksUrl(documentId)}/pages/${page}?book_sha256=${bookSha256}`)
      .then((marks) => alive && setLoaded({ key, marks }))
      .catch((error) => alive && setSaid({ key, text: reason(error, 'marksLoadError') }))
    return () => {
      alive = false
    }
  }, [documentId, page, bookSha256, key, reload])

  const say = useCallback((text: MarkMessage) => setSaid({ key: current.current, text }), [])
  const refresh = useCallback(() => {
    setReload((n) => n + 1)
    changed.current()
  }, [])

  const toVault = useCallback(async () => {
    try {
      const result = await saveMarksToVault(documentId)
      say(
        result.warning != null
          ? { raw: result.warning }
          : result.path
            ? { copy: 'vaultSaved', vars: { path: result.path } }
            : { copy: 'vaultChoose' }
      )
    } catch (error) {
      say(reason(error, 'vaultError'))
    }
  }, [documentId, say])

  useEffect(() => {
    const follow = (event: Event): void => {
      if ((event as CustomEvent<number>).detail !== documentId) return
      refresh()
      saveMarksToVault(documentId)
        .then((result) => result.warning && say({ raw: result.warning }))
        .catch((error) => say(reason(error, 'vaultError')))
    }
    window.addEventListener(CHANGED, follow)
    return () => window.removeEventListener(CHANGED, follow)
  }, [documentId, refresh, say])

  const change = async (
    method: 'POST' | 'PUT' | 'DELETE',
    path: string,
    body: unknown
  ): Promise<boolean> => {
    try {
      const result = await api<{ highlight?: ReaderHighlight; vault_warning?: string | null }>(
        method,
        `${marksUrl(documentId)}/highlights${path}`,
        body
      )
      say({ raw: result.vault_warning ?? '' })
      // Shown at once, so the next edit already uses the new version; the reload then confirms it.
      const id = path.slice(1)
      if (id)
        setLoaded((old) =>
          old?.key === key
            ? {
                key,
                marks: {
                  ...old.marks,
                  highlights: old.marks.highlights.flatMap((h) =>
                    h.id !== id
                      ? [h]
                      : method === 'PUT' && result.highlight
                        ? [result.highlight]
                        : []
                  )
                }
              }
            : old
        )
      return true
    } catch (error) {
      say(reason(error, 'marksSaveError'))
      return false
    } finally {
      refresh()
    }
  }

  return {
    marks: loaded?.key === key ? loaded.marks : null,
    message:
      said.key === key
        ? 'raw' in said.text
          ? said.text.raw
          : screenText(READER_MARKS_MESSAGES, locale, said.text.copy, said.text.vars)
        : '',
    add: (picked, note) => change('POST', '', { book_sha256: bookSha256, page, note, ...picked }),
    editNote: (h, note) => change('PUT', `/${h.id}`, { version: h.version, note }),
    remove: (h) => change('DELETE', `/${h.id}`, { version: h.version }),
    toVault
  }
}
