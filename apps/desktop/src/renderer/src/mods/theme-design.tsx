import { useState } from 'react'
import { getProgress } from '../api/client'
import { useGate } from '../gate/gate-host'
import { Button } from '../components/ui/button'
import { tokens } from '../design/tokens'
import { contrastRatio } from '../lib/contrast'
import { useLocale } from '../i18n/locale-context'
import { MODS_MESSAGES, type ModsMessageKey } from '../i18n/screens/mods'
import { screenText } from '../i18n/screens/types'

import {
  fonts,
  scales,
  coreColors,
  colors,
  HEX,
  modeKeys,
  type Mode,
  type Font,
  type Scale,
  type CoreColor,
  type Color,
  type Theme,
  type ThemePatch
} from './theme-design-contract'

const labelKeys: Record<Color, ModsMessageKey> = {
  bg: 'colorBg',
  surface: 'colorSurface',
  surface2: 'colorSurface2',
  fg: 'colorFg',
  accent: 'colorAccent',
  muted: 'colorMuted',
  accent_fg: 'colorAccentFg',
  info: 'colorInfo',
  success: 'colorSuccess',
  warning: 'colorWarning',
  danger: 'colorDanger',
  line: 'colorLine'
}
const coreDefaults: Record<CoreColor, string> = {
  bg: tokens.dark.bg,
  surface: tokens.dark.surface,
  surface2: tokens.dark.surface2,
  fg: tokens.dark.text,
  accent: tokens.dark.accent
}
const fontFamily: Record<Font, string> = {
  inter: 'Inter Variable, sans-serif',
  system: 'system-ui, sans-serif',
  noto: 'Noto Sans Devanagari, sans-serif',
  'source-serif': 'Source Serif 4 Variable, Georgia, serif',
  mono: 'ui-monospace, monospace'
}

const earnedAccents = [
  { name: 'Jade', level: 2, colors: ['#70CBA9', '#17634D'] },
  { name: 'Sunrise', level: 3, colors: ['#F3AF64', '#7B390B'] }
]

function EarnedAccents({
  busy,
  palette,
  choose
}: {
  busy: boolean
  palette: Record<CoreColor, string>
  choose: (color: string) => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: ModsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MODS_MESSAGES, locale, key, vars)
  const [level, setLevel] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  async function load(): Promise<void> {
    setLoading(true)
    setError(false)
    setLevel(null)
    try {
      const progress = await getProgress()
      if (!Number.isSafeInteger(progress.level) || progress.level < 1)
        throw Error('Level unavailable')
      setLevel(progress.level)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }
  return (
    <section aria-label={msg('earnedAccentsAria')} className="space-y-2">
      <Button type="button" disabled={busy || loading} onClick={() => void load()}>
        {msg('checkUnlockedAccents')}
      </Button>
      {error && <p role="status">{msg('accentsError')}</p>}
      {level !== null &&
        earnedAccents.map(({ name, level: required, colors: candidates }) => {
          const pick = candidates.find((color) =>
            (['bg', 'surface', 'surface2'] as const).every(
              (key) => HEX.test(palette[key]) && contrastRatio(color, palette[key]) >= 4.5
            )
          )
          return (
            <Button
              key={name}
              type="button"
              disabled={busy || required > level || !pick}
              onClick={() => pick && choose(pick)}
            >
              {name}
              {required > level
                ? msg('accentLevelRequired', { level: required })
                : !pick
                  ? msg('accentContrastUnavailable')
                  : ''}
            </Button>
          )
        })}
    </section>
  )
}

function minimumContrast(theme: Theme, foreground: 'fg' | 'accent'): number {
  return Math.min(
    ...(['bg', 'surface', 'surface2'] as const).map((key) =>
      contrastRatio(theme[foreground], theme[key])
    )
  )
}

export function ThemeSummary({ theme }: { theme: Theme | null }): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: ModsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MODS_MESSAGES, locale, key, vars)
  if (theme === null)
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted">{msg('themeLegacy')}</p>
        <div
          role="group"
          aria-label={msg('sampleAria')}
          className="rounded border p-3"
          style={{
            backgroundColor: coreDefaults.bg,
            color: coreDefaults.fg,
            fontFamily: fontFamily.inter,
            fontSize: '16px'
          }}
        >
          {msg('sampleQuote')}
        </div>
      </div>
    )
  return (
    <div className="space-y-2 text-sm">
      <p>
        {msg('themeSummary', {
          mode: msg(modeKeys[theme.mode]),
          font: theme.font,
          scale: theme.text_scale
        })}
      </p>
      <div
        role="group"
        aria-label={msg('sampleAria')}
        className="rounded border p-3"
        style={{
          backgroundColor: theme.bg,
          color: theme.fg,
          borderColor: theme.line,
          fontFamily: fontFamily[theme.font],
          fontSize: `${(16 * theme.text_scale) / 100}px`
        }}
      >
        <div className="rounded p-2" style={{ backgroundColor: theme.surface }}>
          <span style={{ color: theme.accent }}>{msg('samplePreview')}</span>
          <p style={{ backgroundColor: theme.surface2 }}>{msg('sampleQuote')}</p>
        </div>
      </div>
      <p className="text-xs text-muted">
        {msg('minContrast', {
          fg: minimumContrast(theme, 'fg').toFixed(2),
          accent: minimumContrast(theme, 'accent').toFixed(2)
        })}
      </p>
      <dl className="grid grid-cols-2 gap-2">
        {colors.map((key) => (
          <div key={key} className="flex flex-col gap-1">
            <dt className="text-xs text-muted">{msg(labelKeys[key])}</dt>
            <dd className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block h-4 w-4 rounded border border-line"
                style={{ backgroundColor: theme[key] }}
              />
              {theme[key]}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function ThemeDesign({
  theme,
  busy,
  onPreview
}: {
  theme: Theme | null
  busy: boolean
  onPreview: (patch: ThemePatch) => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: ModsMessageKey): string => screenText(MODS_MESSAGES, locale, key)
  const [mode, setMode] = useState<Mode | 'legacy'>(theme?.mode ?? 'legacy')
  const [font, setFont] = useState<Font>(theme?.font ?? 'inter')
  const [scale, setScale] = useState<Scale>(theme?.text_scale ?? 100)
  const [palette, setPalette] = useState<Record<CoreColor, string>>(
    theme
      ? (Object.fromEntries(coreColors.map((key) => [key, theme[key]])) as Record<
          CoreColor,
          string
        >)
      : coreDefaults
  )
  const gate = useGate()
  const valid = mode !== 'custom' || coreColors.every((key) => HEX.test(palette[key]))
  function submit(): void {
    if (!valid || busy) return
    onPreview(
      mode === 'legacy'
        ? null
        : mode === 'custom'
          ? { mode, font, text_scale: scale, ...palette }
          : { mode, font, text_scale: scale }
    )
  }
  return (
    <form
      className="space-y-3 rounded border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <h4 className="font-semibold">{msg('visualDesignHeading')}</h4>
      <p className="text-sm text-muted">{msg('visualDesignBody')}</p>
      {!gate.privacyPending && !gate.privacyUncertain && !gate.annotationsLocked && (
        <EarnedAccents
          key={gate.privacyRevision}
          busy={busy}
          palette={palette}
          choose={(accent) => {
            setMode('custom')
            setPalette((current) => ({ ...current, accent }))
          }}
        />
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block text-sm">
          {msg('themeMode')}
          <select
            className="block w-full rounded border border-line bg-app-bg p-2"
            value={mode}
            onChange={(event) => setMode(event.currentTarget.value as Mode | 'legacy')}
            disabled={busy}
          >
            <option value="legacy">{msg('modeLegacy')}</option>
            {(Object.keys(modeKeys) as Mode[]).map((value) => (
              <option key={value} value={value}>
                {msg(modeKeys[value])}
              </option>
            ))}
          </select>
        </label>
        {mode !== 'legacy' && (
          <>
            <label className="block text-sm">
              {msg('localFont')}
              <select
                className="block w-full rounded border border-line bg-app-bg p-2"
                value={font}
                onChange={(event) => setFont(event.currentTarget.value as Font)}
                disabled={busy}
              >
                {fonts.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              {msg('textSize')}
              <select
                className="block w-full rounded border border-line bg-app-bg p-2"
                value={scale}
                onChange={(event) => setScale(Number(event.currentTarget.value) as Scale)}
                disabled={busy}
              >
                {scales.map((value) => (
                  <option key={value} value={value}>
                    {value}%
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {mode === 'custom' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {coreColors.map((key) => (
            <label className="block text-sm" key={key}>
              {msg(labelKeys[key])}
              <div className="flex items-center gap-2">
                <input
                  className="block min-w-0 flex-1 rounded border border-line bg-app-bg p-2"
                  value={palette[key]}
                  onChange={(event) =>
                    setPalette({ ...palette, [key]: event.currentTarget.value.toUpperCase() })
                  }
                  disabled={busy}
                  maxLength={7}
                  placeholder="#RRGGBB"
                />
                {HEX.test(palette[key]) && (
                  <span
                    aria-hidden="true"
                    className="h-6 w-6 rounded border border-line"
                    style={{ backgroundColor: palette[key] }}
                  />
                )}
              </div>
            </label>
          ))}
          {!valid && <p className="text-sm text-danger">{msg('hexError')}</p>}
        </div>
      )}
      <Button type="submit" disabled={busy || !valid}>
        {msg('previewVisualDesign')}
      </Button>
    </form>
  )
}
