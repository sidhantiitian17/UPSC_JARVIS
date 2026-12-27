import { useEffect, useState } from 'react'
import type { LookPictures } from '@jarvis/shared/src/ipc-ext/look'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { LOOK_MESSAGES, type LookMessageKey } from '../i18n/screens/look'
import { screenText } from '../i18n/screens/types'
import { showLookPictures } from './use-look-pictures'

const PICTURES: [keyof LookPictures, LookMessageKey][] = [
  ['emblem', 'emblem'],
  ['kaanch', 'kaanchPhoto'],
  ['graphite', 'graphitePhoto']
]

/** Says which of the owner's pictures are on this PC, and copies picked ones into the app's folder. */
export function PictureRow(): React.JSX.Element | null {
  const { locale } = useLocale()
  const msg = (key: LookMessageKey, vars?: Record<string, string>): string =>
    screenText(LOOK_MESSAGES, locale, key, vars)
  const look = window.jarvis?.ext?.look
  const [pictures, setPictures] = useState<LookPictures | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ added: boolean; unused: string[]; failed?: true } | null>(
    null
  )

  useEffect(() => {
    let alive = true
    look
      ?.pictures()
      .then((found) => alive && setPictures(found))
      .catch(() => undefined) // the row stays away; the looks themselves are complete
    return () => {
      alive = false
    }
  }, [look])

  if (!look || !pictures) return null
  const missing = PICTURES.filter(([name]) => !pictures[name])
  const add = async (): Promise<void> => {
    setBusy(true)
    setResult(null)
    try {
      const picked = await look.add()
      if (!picked) return
      showLookPictures(document.documentElement, picked.pictures)
      setPictures(picked.pictures)
      setResult({ added: Object.keys(picked.pictures).length > 0, unused: picked.unused })
    } catch {
      setResult({ added: false, unused: [], failed: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-4 text-sm">
      <div className="min-w-60 flex-1">
        <p className="font-semibold">
          {missing.length === PICTURES.length
            ? msg('noPictures')
            : missing.length
              ? msg('missing', { names: missing.map(([, label]) => msg(label)).join(', ') })
              : msg('allPictures')}
        </p>
        {missing.length > 0 && <p className="text-muted">{msg('addHint')}</p>}
      </div>
      <Button
        variant={missing.length === PICTURES.length ? 'primary' : 'secondary'}
        disabled={busy}
        onClick={() => void add()}
      >
        {msg(missing.length ? 'addPictures' : 'changePictures')}
      </Button>
      <div role="status" className="w-full empty:hidden">
        {result?.added && <p className="text-success">{msg('added')}</p>}
        {result && result.unused.length > 0 && (
          <p className="text-warning">{msg('unused', { names: result.unused.join(', ') })}</p>
        )}
        {result?.failed && <p className="text-danger">{msg('addFailed')}</p>}
      </div>
    </div>
  )
}
