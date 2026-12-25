import { useState } from 'react'
import { getProgress } from '../api/client'
import { useGate } from '../gate/gate-host'
import { Button } from '../components/ui/button'
import { contrastRatio } from '../lib/contrast'

import {
  fonts,
  scales,
  coreColors,
  colors,
  HEX,
  type Mode,
  type Font,
  type Scale,
  type CoreColor,
  type Color,
  type Theme,
  type ThemePatch
} from './theme-design-contract'

const labels: Record<Color, string> = {
  bg: 'Background color',
  surface: 'Surface color',
  surface2: 'Secondary surface color',
  fg: 'Text color',
  accent: 'Accent color',
  muted: 'Muted text',
  accent_fg: 'Accent text',
  info: 'Information',
  success: 'Success',
  warning: 'Warning',
  danger: 'Danger',
  line: 'Border'
}
const coreDefaults: Record<CoreColor, string> = {
  bg: '#0F1220',
  surface: '#171B2E',
  surface2: '#1F2440',
  fg: '#E8EAF2',
  accent: '#F4A340'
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
    <section aria-label="Earned accents" className="space-y-2">
      <Button type="button" disabled={busy || loading} onClick={() => void load()}>
        Check unlocked accents
      </Button>
      {error && (
        <p role="status">Could not check your level. Custom colours are still available.</p>
      )}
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
              {required > level ? ` (level ${required})` : !pick ? ' (contrast unavailable)' : ''}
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
  if (theme === null)
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted">Theme: Legacy appearance (existing app defaults)</p>
        <div
          role="group"
          aria-label="Study visual sample"
          className="rounded border p-3"
          style={{
            backgroundColor: coreDefaults.bg,
            color: coreDefaults.fg,
            fontFamily: fontFamily.inter,
            fontSize: '16px'
          }}
        >
          Read, revise, recall.
        </div>
      </div>
    )
  return (
    <div className="space-y-2 text-sm">
      <p>
        Theme: {theme.mode}; font: {theme.font}; text size: {theme.text_scale}%
      </p>
      <div
        role="group"
        aria-label="Study visual sample"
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
          <span style={{ color: theme.accent }}>Study preview</span>
          <p style={{ backgroundColor: theme.surface2 }}>Read, revise, recall.</p>
        </div>
      </div>
      <p className="text-xs text-muted">
        Minimum contrast on the three surfaces: text {minimumContrast(theme, 'fg').toFixed(2)}:1;
        accent {minimumContrast(theme, 'accent').toFixed(2)}:1.
      </p>
      <dl className="grid grid-cols-2 gap-2">
        {colors.map((key) => (
          <div key={key} className="flex flex-col gap-1">
            <dt className="text-xs text-muted">{labels[key]}</dt>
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
      <h4 className="font-semibold">Visual design</h4>
      <p className="text-sm text-muted">
        Choose local appearance preferences. Colors must keep text and accent contrast at least
        4.5:1 against all surfaces. Only an approved preview changes the app.
      </p>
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
          Theme mode
          <select
            className="block w-full rounded border border-line bg-app-bg p-2"
            value={mode}
            onChange={(event) => setMode(event.currentTarget.value as Mode | 'legacy')}
            disabled={busy}
          >
            <option value="legacy">Existing defaults</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="custom">Custom colors</option>
          </select>
        </label>
        {mode !== 'legacy' && (
          <>
            <label className="block text-sm">
              Local font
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
              Text size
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
              {labels[key]}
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
          {!valid && <p className="text-sm text-danger">Enter all five colors as #RRGGBB.</p>}
        </div>
      )}
      <Button type="submit" disabled={busy || !valid}>
        Preview visual design
      </Button>
    </form>
  )
}
