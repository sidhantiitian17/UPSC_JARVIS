import { useEffect, useState } from 'react'
import { formatSize, studyProfile } from './study-profile'

/** How far a full copy or restore has come, asked once a second while one may run. */
export function useCopyProgress(active: boolean): string | null {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    const api = studyProfile()
    if (!active || !api) return
    let alive = true
    const timer = setInterval(() => {
      api
        .status()
        .then(({ job }) => {
          if (alive)
            setText(
              job ? `Copying files: ${formatSize(job.done)} of ${formatSize(job.total)}…` : null
            )
        })
        .catch(() => undefined)
    }, 1000)
    return () => {
      alive = false
      clearInterval(timer)
      setText(null)
    }
  }, [active])
  return text
}
