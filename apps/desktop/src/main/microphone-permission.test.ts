import { describe, expect, it } from 'vitest'
import {
  createMicrophonePermissionGate,
  existingPermissionAllowed,
  sameAppDocument
} from './microphone-permission'

const owner = { webContents: {}, frame: {}, documentUrl: 'file:///app/out/renderer/index.html' }
const target = {
  webContents: owner.webContents,
  frame: owner.frame,
  url: owner.documentUrl + '#/interview',
  mainFrame: true,
  foreground: true
}
const turn = { turnId: 'session-a:1', privacyGeneration: 3 }
const start = { ...target, ...turn, ownerStarted: true, runtimeReady: true }
const audio = { ...target, ...turn, permission: 'media', mediaTypes: ['audio'] }

describe('exact owner document and existing browser permission policy', () => {
  it('accepts only the exact installed document or configured dev URL, never arbitrary file or same-origin path', () => {
    expect(sameAppDocument(target.url, owner.documentUrl)).toBe(true)
    expect(
      sameAppDocument('file:///app/out/renderer/index.html.evil#/interview', owner.documentUrl)
    ).toBe(false)
    expect(sameAppDocument('file:///tmp/other.html', owner.documentUrl)).toBe(false)
    expect(sameAppDocument('http://localhost:5173/#/study', 'http://localhost:5173')).toBe(true)
    expect(sameAppDocument('http://localhost:5173/other#/study', 'http://localhost:5173')).toBe(
      false
    )
    expect(sameAppDocument('https://evil.test/#/interview', owner.documentUrl)).toBe(false)
  })
  it('keeps only focused exact-owner sanitized clipboard write; denies capture and reads even for owner', () => {
    expect(existingPermissionAllowed('clipboard-sanitized-write', target, owner)).toBe(true)
    expect(existingPermissionAllowed('fullscreen', target, owner)).toBe(true)
    expect(existingPermissionAllowed('fullscreen', target, null)).toBe(false)
    for (const permission of [
      'media',
      'display-capture',
      'captured-surface-control',
      'clipboard-read',
      'unknown'
    ]) {
      expect(existingPermissionAllowed(permission, target, owner)).toBe(false)
    }
    expect(
      existingPermissionAllowed('clipboard-sanitized-write', { ...target, frame: {} }, owner)
    ).toBe(false)
    expect(
      existingPermissionAllowed('clipboard-sanitized-write', { ...target, mainFrame: false }, owner)
    ).toBe(false)
    expect(
      existingPermissionAllowed(
        'clipboard-sanitized-write',
        { ...target, foreground: false },
        owner
      )
    ).toBe(false)
    expect(
      existingPermissionAllowed(
        'clipboard-sanitized-write',
        { ...target, url: 'file:///private.html' },
        owner
      )
    ).toBe(false)
    expect(existingPermissionAllowed('clipboard-sanitized-write', target, null)).toBe(false)
  })
})
describe('future microphone permission seam (not live)', () => {
  it('defaults deny and requires explicit owner + verified runtime, exact audio and one-use request', () => {
    const gate = createMicrophonePermissionGate(owner, () => 100)
    expect(gate.decide(audio, 'check')).toBe(false)
    expect(gate.start({ ...start, runtimeReady: false })).toBe(false)
    expect(gate.start({ ...start, ownerStarted: false })).toBe(false)
    expect(gate.start(start)).toBe(true)
    expect(gate.decide(audio, 'check')).toBe(true)
    expect(gate.decide(audio, 'request')).toBe(true)
    expect(gate.decide(audio, 'request')).toBe(false)
    expect(gate.decide(audio, 'check')).toBe(false)
  })
  it.each([
    { ...audio, permission: 'display-capture' },
    { ...audio, mediaTypes: ['video'] },
    { ...audio, mediaTypes: ['audio', 'video'] },
    { ...audio, mediaTypes: undefined },
    { ...audio, mediaTypes: [] },
    { ...audio, permission: 'unknown' },
    { ...audio, webContents: {} },
    { ...audio, frame: {} },
    { ...audio, mainFrame: false },
    { ...audio, foreground: false },
    { ...audio, url: owner.documentUrl + '#/study' },
    { ...audio, url: 'file:///tmp/private.html#/interview' },
    { ...audio, turnId: 'session-a:2' },
    { ...audio, privacyGeneration: 4 }
  ])('refuses mismatched media, capability or owner and revokes authority', (request) => {
    const gate = createMicrophonePermissionGate(owner, () => 100)
    expect(gate.start(start)).toBe(true)
    expect(gate.decide(request, 'request')).toBe(false)
    expect(gate.decide(audio, 'request')).toBe(false)
  })
  it('refuses start outside interview or with foreign top-level identity, and clock expiry/rollback', () => {
    let time = 100
    const gate = createMicrophonePermissionGate(owner, () => time)
    expect(gate.start({ ...start, url: owner.documentUrl + '#/today' })).toBe(false)
    expect(gate.start({ ...start, frame: {} })).toBe(false)
    expect(gate.start(start)).toBe(true)
    time = 5100
    expect(gate.decide(audio, 'request')).toBe(false)
    expect(gate.start(start)).toBe(true)
    time = 5099
    expect(gate.decide(audio, 'request')).toBe(false)
  })
  it('explicit stop/cancel/privacy/leave revoke prevents late requests, even same exact turn', () => {
    const gate = createMicrophonePermissionGate(owner, () => 100)
    for (const _event of ['stop', 'cancel', 'privacy', 'leave']) {
      void _event
      expect(gate.start(start)).toBe(true)
      gate.revoke()
      expect(gate.decide(audio, 'request')).toBe(false)
    }
  })
})
