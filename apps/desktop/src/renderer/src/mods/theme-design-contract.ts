import type { ModsMessageKey } from '../i18n/screens/mods'
import { readTheme, type ThemeV2 } from './theme-profile'

export const fonts = ['inter', 'system', 'noto', 'source-serif', 'mono'] as const
export const scales = [100, 112, 125, 150, 175, 200] as const
export const coreColors = ['bg', 'surface', 'surface2', 'fg', 'accent'] as const
export const colors = [
  ...coreColors,
  'muted',
  'accent_fg',
  'info',
  'success',
  'warning',
  'danger',
  'line'
] as const
export type Mode = ThemeV2['mode']
export type Font = (typeof fonts)[number]
export type Scale = (typeof scales)[number]
export type CoreColor = (typeof coreColors)[number]
export type Color = (typeof colors)[number]
export type Theme = ThemeV2
type ThemeBase = { font: Font; text_scale: Scale }
export type ThemePatch =
  | (ThemeBase &
      ({ mode: 'dark' | 'black' | 'light' } | ({ mode: 'custom' } & Record<CoreColor, string>)))
  | null
export const modeKeys: Record<Mode, ModsMessageKey> = {
  dark: 'modeDark',
  black: 'modeBlack',
  light: 'modeLight',
  custom: 'modeCustom'
}
export const HEX = /^#[0-9A-F]{6}$/
const fields = ['palette_version', 'mode', 'font', 'text_scale', ...colors] as const
export function validTheme(value: Theme | null): boolean {
  return value === null || readTheme(value) !== null
}
export function sameTheme(a: Theme | null, b: Theme | null): boolean {
  return a === null || b === null ? a === b : fields.every((key) => a[key] === b[key])
}
