// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it } from 'vitest'
import { createPermissionGrants } from './permission-grants'

const page = (): WebContents => new EventEmitter() as unknown as WebContents
const audio = { mediaTypes: ['audio'] }
const video = { mediaTypes: ['video'] }
const both = { mediaTypes: ['audio', 'video'] }

describe('extension permission grants', () => {
  it('refuses the camera, the microphone and both when nothing is granted', () => {
    const grants = createPermissionGrants()
    for (const request of [audio, video, both, { mediaType: 'audio' }, { mediaType: 'video' }])
      expect(grants.allows(page(), 'media', request)).toBe(false)
  })

  it('allows only the granted permission in the granted window while the feature is active', () => {
    const grants = createPermissionGrants()
    const own = page()
    let active = true
    grants.add(own, 'microphone', () => active)
    expect(grants.allows(own, 'media', audio)).toBe(true)
    expect(grants.allows(own, 'media', { mediaType: 'audio' })).toBe(true)
    for (const request of [video, both, { mediaTypes: [] }, { mediaType: 'unknown' }, {}])
      expect(grants.allows(own, 'media', request)).toBe(false)
    expect(grants.allows(own, 'display-capture', audio)).toBe(false)
    expect(grants.allows(page(), 'media', audio)).toBe(false)
    active = false
    expect(grants.allows(own, 'media', audio)).toBe(false)
    active = true
    expect(grants.allows(own, 'media', audio)).toBe(false)
  })

  it('needs a grant for each of the camera and the microphone', () => {
    const grants = createPermissionGrants()
    const own = page()
    grants.add(own, 'microphone', () => true)
    const revoke = grants.add(own, 'camera', () => true)
    expect(grants.allows(own, 'media', both)).toBe(true)
    revoke()
    expect(grants.allows(own, 'media', both)).toBe(false)
    expect(grants.allows(own, 'media', audio)).toBe(true)
  })

  it('refuses when the feature cannot say that it is active', () => {
    const grants = createPermissionGrants()
    const own = page()
    grants.add(own, 'camera', () => {
      throw new Error('gone')
    })
    expect(grants.allows(own, 'media', video)).toBe(false)
  })

  it.each(['did-finish-load', 'render-process-gone', 'destroyed'])('ends on %s', (event) => {
    const grants = createPermissionGrants()
    const own = page()
    grants.add(own, 'microphone', () => true)
    own.emit(event as 'destroyed')
    expect(grants.allows(own, 'media', audio)).toBe(false)
  })
})
