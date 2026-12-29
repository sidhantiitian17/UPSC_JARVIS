import { useEffect } from 'react'
import type { LookPictures } from '@jarvis/shared/src/ipc-ext/look'

const NAMES = ['emblem', 'kaanch', 'graphite'] as const
const SAFE = /^data:image\/(?:svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/

/** Hands the owner's pictures to looks.css. `data-pictures` names the ones that are there. */
export function showLookPictures(root: HTMLElement, pictures: LookPictures): void {
  const found = NAMES.filter((name) => SAFE.test(pictures?.[name] ?? ''))
  for (const name of NAMES) {
    if (found.includes(name)) root.style.setProperty(`--look-${name}`, `url("${pictures[name]}")`)
    else root.style.removeProperty(`--look-${name}`)
  }
  if (found.length) root.dataset.pictures = found.join(' ')
  else delete root.dataset.pictures
}

export function useLookPictures(): void {
  useEffect(() => {
    let alive = true
    const root = document.documentElement
    const read = (): void => {
      if (root.dataset.pictures?.split(' ').length === NAMES.length) return
      window.jarvis?.ext?.look
        ?.pictures()
        .then((pictures) => alive && showLookPictures(root, pictures))
        .catch(() => undefined) // every look is complete without them
    }
    read()
    // A picture put into the folder while the app runs shows when the owner comes back to the window.
    window.addEventListener('focus', read)
    return () => {
      alive = false
      window.removeEventListener('focus', read)
    }
  }, [])
}
