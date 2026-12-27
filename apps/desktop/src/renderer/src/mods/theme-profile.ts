import { contrastRatio, luminance } from '../lib/contrast'

const COLOR_KEYS = [
  'bg',
  'surface',
  'surface2',
  'fg',
  'accent',
  'muted',
  'accent_fg',
  'info',
  'success',
  'warning',
  'danger',
  'line'
] as const
type ColorKey = (typeof COLOR_KEYS)[number]

export type ThemeV2 = Record<ColorKey, string> & {
  palette_version: 2
  /** dark is Graphite, black is Graphite in complete black, light is Kaanch. */
  mode: 'dark' | 'black' | 'light' | 'custom'
  font: 'inter' | 'system' | 'noto' | 'source-serif' | 'mono'
  text_scale: 100 | 112 | 125 | 150 | 175 | 200
}

const KEYS = new Set<string>([...COLOR_KEYS, 'palette_version', 'mode', 'font', 'text_scale'])

/** Treat the local reply as data, not authority to inject a stylesheet. */
export function readTheme(value: unknown): ThemeV2 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const theme = value as Record<string, unknown>
  if (
    Object.keys(theme).length !== KEYS.size ||
    Object.keys(theme).some((key) => !KEYS.has(key)) ||
    theme.palette_version !== 2 ||
    !['dark', 'black', 'light', 'custom'].includes(theme.mode as string) ||
    !['inter', 'system', 'noto', 'source-serif', 'mono'].includes(theme.font as string) ||
    ![100, 112, 125, 150, 175, 200].includes(theme.text_scale as number) ||
    !COLOR_KEYS.every((key) => typeof theme[key] === 'string' && /^#[0-9A-F]{6}$/.test(theme[key]))
  )
    return null
  const resolved = theme as ThemeV2
  // Independently retain the backend's accessibility thresholds even if the
  // transport returns a forged/corrupt profile.
  const surfaces = [resolved.bg, resolved.surface, resolved.surface2]
  const onSurface = [
    resolved.fg,
    resolved.muted,
    resolved.accent,
    resolved.info,
    resolved.success,
    resolved.warning,
    resolved.danger
  ]
  if (
    surfaces.some(
      (surface) =>
        onSurface.some((color) => contrastRatio(color, surface) < 4.5) ||
        // The looks have soft lines by design; own colours keep a line that can be seen.
        (resolved.mode === 'custom' && contrastRatio(resolved.line, surface) < 3)
    ) ||
    contrastRatio(resolved.accent_fg, resolved.accent) < 4.5
  )
    return null
  return resolved
}

const CSS_VARS: Record<ColorKey, string> = {
  bg: '--app-bg',
  surface: '--app-surface',
  surface2: '--app-surface-2',
  fg: '--app-fg',
  accent: '--app-accent',
  muted: '--app-muted',
  accent_fg: '--app-accent-fg',
  info: '--app-info',
  success: '--app-success',
  warning: '--app-warning',
  danger: '--app-danger',
  line: '--app-line'
}

const FONT_STACK: Record<ThemeV2['font'], string> = {
  inter: "'Inter Variable', 'Noto Sans Devanagari', system-ui, sans-serif",
  system: "system-ui, 'Noto Sans Devanagari', sans-serif",
  noto: "'Noto Sans Devanagari', 'Inter Variable', system-ui, sans-serif",
  'source-serif': "'Source Serif 4 Variable', 'Noto Sans Devanagari', Georgia, serif",
  mono: "ui-monospace, 'Cascadia Mono', Consolas, 'Noto Sans Devanagari', monospace"
}

/** The look's name for looks.css: what lies behind the page and how panels are drawn. */
const LOOK: Record<ThemeV2['mode'], string> = {
  dark: 'graphite',
  black: 'black',
  light: 'kaanch',
  custom: 'own'
}

/** Apply only named local presentation properties; null restores stylesheet defaults. */
export function applyTheme(root: HTMLElement, value: unknown): void {
  const theme = readTheme(value)
  if (!theme) {
    for (const property of Object.values(CSS_VARS)) root.style.removeProperty(property)
    root.style.removeProperty('--app-font')
    root.style.removeProperty('--app-serif-font')
    root.style.removeProperty('font-size')
    root.style.removeProperty('color-scheme')
    root.removeAttribute('data-theme')
    root.removeAttribute('data-look')
    root.removeAttribute('data-app-text-scale')
    return
  }
  for (const key of COLOR_KEYS) root.style.setProperty(CSS_VARS[key], theme[key])
  root.style.setProperty('--app-font', FONT_STACK[theme.font])
  root.style.setProperty('--app-serif-font', FONT_STACK[theme.font])
  root.style.fontSize = `${theme.text_scale}%`
  const light = theme.mode === 'custom' ? luminance(theme.bg) >= 0.5 : theme.mode === 'light'
  const mode = light ? 'light' : 'dark'
  root.dataset.theme = mode
  root.dataset.look = LOOK[theme.mode]
  root.dataset.appTextScale = String(theme.text_scale)
  root.style.colorScheme = mode
}
