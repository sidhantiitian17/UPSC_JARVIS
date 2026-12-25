import { useCallback, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'

export type PageStripData = components['schemas']['PageStrip']

/** Fixed steps, so a shade means the same time in every book: any, 1, 3 and 10 minutes. */
export const heatLevel = (seconds: number): number =>
  seconds >= 600 ? 4 : seconds >= 180 ? 3 : seconds >= 60 ? 2 : seconds > 0 ? 1 : 0

export function readingTime(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function usePageStrip(documentId: number): [PageStripData | null, () => void] {
  const [loaded, setLoaded] = useState<{ documentId: number; data: PageStripData } | null>(null)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let alive = true
    api<PageStripData>('GET', `/reader-marks/documents/${documentId}/strip`)
      .then((data) => alive && setLoaded({ documentId, data }))
      .catch(() => undefined) // the strip still turns pages without its shades
    return () => {
      alive = false
    }
  }, [documentId, reload])
  const refresh = useCallback(() => setReload((n) => n + 1), [])
  return [loaded?.documentId === documentId ? loaded.data : null, refresh]
}
