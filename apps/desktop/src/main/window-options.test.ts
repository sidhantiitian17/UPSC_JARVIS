// @vitest-environment node
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { isAllowedExternalUrl, secureWebPreferences, windowSize } from './window-options'

describe('window security (CLAUDE.md agent rules)', () => {
  it('keeps contextIsolation and sandbox on and nodeIntegration off', () => {
    const p = secureWebPreferences('/app/preload.js')
    expect(p).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    })
    expect(p.preload).toBe('/app/preload.js')
  })

  it('only https URLs may be opened externally', () => {
    expect(isAllowedExternalUrl('https://example.com/a')).toBe(true)
    for (const bad of [
      'http://example.com',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'not a url',
      ''
    ])
      expect(isAllowedExternalUrl(bad)).toBe(false)
  })

  it('the main entry uses the secure helper and never disables the sandbox', () => {
    const src = readFileSync(resolve(__dirname, 'index.ts'), 'utf-8')
    expect(src).toContain('secureWebPreferences')
    expect(src).not.toMatch(/sandbox:\s*false/)
    expect(src).not.toMatch(/nodeIntegration:\s*true/)
  })

  it('installs both permission callbacks and display denial without connecting future microphone authority', () => {
    const src = readFileSync(resolve(__dirname, 'index.ts'), 'utf-8')
    expect(src).toContain('session.defaultSession.setPermissionCheckHandler')
    expect(src).toContain('session.defaultSession.setPermissionRequestHandler')
    expect(src).toContain('session.defaultSession.setDisplayMediaRequestHandler')
    expect(src).toContain('callback(null)')
    expect(src).toContain('useSystemPicker: false')
    expect(src).not.toContain('createMicrophonePermissionGate')
  })

  it('the preload script does not pull in node-only helpers', () => {
    const src = readFileSync(resolve(__dirname, '../preload/index.ts'), 'utf-8')
    expect(src).not.toContain('@electron-toolkit/preload')
  })
})

describe('window size (specs/side-panel.feature)', () => {
  it('keeps the usual size where the screen has room', () => {
    expect(windowSize({ width: 1920, height: 1032 })).toEqual({
      width: 1280,
      height: 800,
      minWidth: 1100,
      minHeight: 700
    })
  })

  it('never asks for more than a scaled laptop screen has', () => {
    // 1366 x 768 at 125 percent, without the taskbar.
    expect(windowSize({ width: 1092, height: 566 })).toEqual({
      width: 1092,
      height: 566,
      minWidth: 1092,
      minHeight: 566
    })
  })
})
