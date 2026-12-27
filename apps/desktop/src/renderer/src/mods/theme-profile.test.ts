import { afterEach, expect, it } from 'vitest'
import { applyTheme, readTheme } from './theme-profile'

const VALID = {
  palette_version: 2,
  mode: 'custom',
  bg: '#FFFFFF',
  surface: '#F5F5F5',
  surface2: '#EEEEEE',
  fg: '#111111',
  muted: '#333333',
  accent: '#003366',
  accent_fg: '#FFFFFF',
  info: '#003366',
  success: '#005500',
  warning: '#553300',
  danger: '#880000',
  line: '#555555',
  font: 'noto',
  text_scale: 125
}

afterEach(() => applyTheme(document.documentElement, null))

it('admits exact locally supported palette and resets only owned inline styles', () => {
  expect(readTheme(VALID)).toEqual(VALID)
  const root = document.documentElement
  root.style.setProperty('--independent', 'leave')
  applyTheme(root, VALID)
  expect(root.style.getPropertyValue('--app-bg')).toBe('#FFFFFF')
  expect(root.style.getPropertyValue('--app-font')).toContain('Noto Sans Devanagari')
  expect(root.style.colorScheme).toBe('light')
  expect(root.style.fontSize).toBe('125%')
  applyTheme(root, null)
  expect(root.style.getPropertyValue('--app-bg')).toBe('')
  expect(root.style.getPropertyValue('--independent')).toBe('leave')
  root.style.removeProperty('--independent')
})

it.each([
  { bg: 'url(https://example.test/a)' },
  { bg: '#ffffff' },
  { fg: '#FFFFFF' },
  { surface2: '#333333' },
  { accent_fg: '#003366' },
  { line: '#DDDDDD' },
  { font: 'url(https://example.test/font)' },
  { text_scale: '125' },
  { text_scale: 201 },
  { text_scale: 176 },
  { mode: 'system' },
  { palette_version: 1 },
  { extra_css: 'color: red' }
])('fails closed on malformed or unsafe theme: %o', (patch) => {
  expect(readTheme({ ...VALID, ...patch })).toBeNull()
  const root = document.documentElement
  applyTheme(root, VALID)
  applyTheme(root, { ...VALID, ...patch })
  expect(root.style.getPropertyValue('--app-bg')).toBe('')
  expect(root.style.getPropertyValue('--app-font')).toBe('')
  expect(root.style.fontSize).toBe('')
  expect(root).not.toHaveAttribute('data-theme')
})

it.each([175, 200])('admits and resets explicitly approved %i percent text scale', (text_scale) => {
  const theme = { ...VALID, text_scale }
  expect(readTheme(theme)).toEqual(theme)
  applyTheme(document.documentElement, theme)
  expect(document.documentElement.style.fontSize).toBe(`${text_scale}%`)
  applyTheme(document.documentElement, null)
  expect(document.documentElement.style.fontSize).toBe('')
})

it.each([
  ['dark', 'graphite', 'dark'],
  ['black', 'black', 'dark'],
  ['light', 'kaanch', 'light'],
  ['custom', 'own', 'light']
])('names the look and the scheme of %s', (mode, look, scheme) => {
  const root = document.documentElement
  applyTheme(root, { ...VALID, mode })
  expect(root).toHaveAttribute('data-look', look)
  expect(root).toHaveAttribute('data-theme', scheme)
  applyTheme(root, null)
  expect(root).not.toHaveAttribute('data-look')
})
