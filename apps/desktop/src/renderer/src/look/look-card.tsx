import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { tokens } from '../design/tokens'
import { useLocale } from '../i18n/locale-context'
import { LOOK_MESSAGES, type LookMessageKey } from '../i18n/screens/look'
import { screenText } from '../i18n/screens/types'
import { cn } from '../lib/utils'
import { readTheme, type ThemeV2 } from '../mods/theme-profile'
import { PictureRow } from './picture-row'

type Mods = {
  profile: { theme: unknown }
  revision: string | null
  pending: unknown
}
type Look = Exclude<ThemeV2['mode'], 'custom'>
const LOOKS: { mode: Look; name: LookMessageKey; hint: LookMessageKey }[] = [
  { mode: 'dark', name: 'graphite', hint: 'graphiteHint' },
  { mode: 'black', name: 'black', hint: 'blackHint' },
  { mode: 'light', name: 'kaanch', hint: 'kaanchHint' }
]

/** A small drawing of the look: its side panel, a card and the main button. */
function Sample({ mode }: { mode: Look }): React.JSX.Element {
  const c = tokens[mode]
  return (
    <span
      aria-hidden="true"
      className="flex h-20 w-full overflow-hidden rounded-lg"
      style={{ background: mode === 'light' ? 'linear-gradient(#34639a, #a9c8df)' : c.bg }}
    >
      <span
        className="w-1/4"
        style={{ background: c.surface, opacity: mode === 'light' ? 0.85 : 0.6 }}
      />
      <span className="flex flex-1 items-end p-2">
        <span
          className="flex h-8 w-full items-center justify-end rounded-md px-2"
          style={{ background: c.surface }}
        >
          <span
            className="h-3 w-8 rounded-sm"
            style={{ background: mode === 'light' ? c.accent : c.text }}
          />
        </span>
      </span>
    </span>
  )
}

/** One click changes the look. The click is the owner's approval, so it needs no second one. */
export function LookCard(): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: LookMessageKey): string => screenText(LOOK_MESSAGES, locale, key)
  const [now, setNow] = useState<ThemeV2['mode'] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<LookMessageKey | null>(null)

  useEffect(() => {
    let alive = true
    const load = (): void => {
      api<Mods>('GET', '/mods')
        .then(({ profile }) => alive && setNow(readTheme(profile.theme)?.mode ?? 'dark'))
        .catch(() => alive && setProblem('unread'))
    }
    load()
    window.addEventListener('jarvis:mods-changed', load)
    return () => {
      alive = false
      window.removeEventListener('jarvis:mods-changed', load)
    }
  }, [])

  const choose = async (mode: Look): Promise<void> => {
    if (busy || mode === now) return
    setBusy(true)
    setProblem(null)
    try {
      const { profile, revision, pending } = await api<Mods>('GET', '/mods')
      if (pending) {
        setProblem('waiting')
        return
      }
      const theme = readTheme(profile.theme)
      const { nonce, digest } = await api<{ nonce: string; digest: string }>(
        'POST',
        '/mods/propose/patch',
        {
          patch: {
            theme: { mode, font: theme?.font ?? 'inter', text_scale: theme?.text_scale ?? 100 }
          },
          expected_revision: revision
        }
      )
      await api('POST', '/mods/confirm', { nonce, digest, confirmed: true })
      setNow(mode)
      window.dispatchEvent(new Event('jarvis:mods-changed'))
    } catch {
      setProblem('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card lang={locale} className="flex max-w-3xl flex-col gap-3">
      <h2 className="text-xl font-semibold">{msg('heading')}</h2>
      <div role="group" aria-label={msg('heading')} className="grid gap-3 sm:grid-cols-3">
        {LOOKS.map(({ mode, name, hint }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={now === mode}
            disabled={busy}
            onClick={() => void choose(mode)}
            className={cn(
              'flex flex-col gap-2 rounded-lg p-2 text-left text-sm',
              now === mode ? 'bg-control' : 'hover:bg-surface-2'
            )}
          >
            <Sample mode={mode} />
            <span className="font-semibold">
              {msg(name)}{' '}
              {now === mode && <span className="font-normal text-muted">{msg('inUse')}</span>}
            </span>
            <span className="text-muted">{msg(hint)}</span>
          </button>
        ))}
      </div>
      {now === 'custom' && <p className="text-sm text-muted">{msg('own')}</p>}
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {msg(problem)}
        </p>
      )}
      <PictureRow />
    </Card>
  )
}
