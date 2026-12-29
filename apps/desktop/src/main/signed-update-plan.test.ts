// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createTrustedManifestVerifier,
  publisherTrustConfigured,
  verifyPinnedManifest
} from './signed-update-manifest'
import { openOfflineFixturePlan, type VerifiedSlot } from './signed-update-plan'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const fixtureTrust = createTrustedManifestVerifier(
  publicKey.export({ type: 'spki', format: 'pem' }).toString()
)
const sha = (value: Buffer): string => createHash('sha256').update(value).digest('hex')
const profile = 'a'.repeat(64)
const otherProfile = 'b'.repeat(64)
const now = 1_000_000

function signedFixture(
  version: string,
  bytes: Buffer
): { slot: VerifiedSlot; manifest: Buffer; signature: Buffer; artifact: Buffer } {
  const release = { version, asset: { size: bytes.length, sha256: sha(bytes) } }
  const manifest = Buffer.from(
    JSON.stringify({
      schema_version: 1,
      version,
      asset_name: `UPSC-JARVIS-${version}-setup.exe`,
      size: bytes.length,
      sha256: sha(bytes)
    })
  )
  const signature = sign(null, manifest, privateKey)
  const slot = {
    release,
    manifest: manifest.toString('base64'),
    signature: signature.toString('base64'),
    fixture: bytes.toString('base64')
  }
  return { slot, manifest, signature, artifact: bytes }
}

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }))
)

const old = (): ReturnType<typeof signedFixture> =>
  signedFixture('1.0.0', Buffer.from('synthetic known-good data'))
const next = (): ReturnType<typeof signedFixture> =>
  signedFixture('1.1.0', Buffer.from('synthetic new data'))
const recheck = (
  slot: VerifiedSlot,
  identity = profile
): { latest: VerifiedSlot['release']; checkedAt: number; profileIdentity: string } => ({
  latest: slot.release,
  checkedAt: now,
  profileIdentity: identity
})

describe('signed publisher manifest', () => {
  it('uses an explicitly pinned key only and is unavailable in this app build', () => {
    const sample = next()
    expect(publisherTrustConfigured).toBe(false)
    expect(verifyPinnedManifest(sample.manifest, sample.signature, sample.slot.release)).toBeNull()
    expect(fixtureTrust(sample.manifest, sample.signature, sample.slot.release)?.version).toBe(
      '1.1.0'
    )
    const other = generateKeyPairSync('ed25519')
    const untrusted = sign(null, sample.manifest, other.privateKey)
    expect(fixtureTrust(sample.manifest, untrusted, sample.slot.release)).toBeNull()
  })

  it('rejects even valid signatures for noncanonical and mismatched manifest bytes', () => {
    const sample = next()
    for (const bytes of [
      Buffer.from(sample.manifest.toString() + '\n'),
      Buffer.from(
        sample.manifest
          .toString()
          .replace('{"schema_version":1', '{"schema_version":1,"schema_version":1')
      ),
      Buffer.from(sample.manifest.toString().replace('setup.exe', 'other.exe')),
      Buffer.from(sample.manifest.toString().replace('"version":"1.1.0"', '"version":"1.2.0"'))
    ]) {
      expect(fixtureTrust(bytes, sign(null, bytes, privateKey), sample.slot.release)).toBeNull()
    }
    expect(fixtureTrust(sample.manifest, sample.signature, old().slot.release)).toBeNull()
  })
})

function fixtureStore(): {
  directory: string
  store: ReturnType<typeof openOfflineFixturePlan>
  previous: VerifiedSlot
  candidate: VerifiedSlot
} {
  const directory = mkdtempSync(join(tmpdir(), 'jarvis-signed-fixture-'))
  directories.push(directory)
  const previous = old().slot,
    candidate = next().slot
  const store = openOfflineFixturePlan(directory, fixtureTrust)
  store.seedFixture(previous)
  return { directory, store, previous, candidate }
}

describe('offline non-executable artifact plan', () => {
  it('refuses stale/revoked/replaced/downgrade release and mismatched profile', () => {
    const { store, previous, candidate } = fixtureStore()
    for (const check of [
      { ...recheck(candidate), latest: null },
      {
        ...recheck(candidate),
        latest: {
          ...candidate.release,
          asset: { ...candidate.release.asset, sha256: 'f'.repeat(64) }
        }
      },
      { ...recheck(candidate), checkedAt: now - 900_000 },
      recheck(candidate, otherProfile)
    ]) {
      expect(() => store.stageFixture(candidate, check, profile, now)).toThrow(
        'Update plan refused'
      )
    }
    expect(() => store.stageFixture(previous, recheck(previous), profile, now)).toThrow(
      'Update plan refused'
    )
    expect(store.inspect().stable?.version).toBe('1.0.0')
  })

  it('recovers the last verified stable slot on reopening a tentative transaction', () => {
    const { directory, store, candidate } = fixtureStore()
    const ticket = store.stageFixture(candidate, recheck(candidate), profile, now)
    store.beginFixture(ticket, recheck(candidate), profile, now)
    expect(store.inspect().phase).toBe('tentative')
    const restarted = openOfflineFixturePlan(directory, fixtureTrust)
    expect(restarted.recoverInterrupted().stable?.version).toBe('1.0.0')
    expect(restarted.inspect().phase).toBe('stable')
    expect(() => restarted.finishFixture(ticket, recheck(candidate), profile, now)).toThrow(
      'Update plan refused'
    )
  })

  it('leaves the previous durable journal when replacement is interrupted', () => {
    const { directory, store, candidate } = fixtureStore()
    const ticket = store.stageFixture(candidate, recheck(candidate), profile, now)
    const interrupted = openOfflineFixturePlan(directory, fixtureTrust, () => {
      throw new Error('synthetic interruption before rename')
    })
    expect(() => interrupted.beginFixture(ticket, recheck(candidate), profile, now)).toThrow(
      'Update plan refused'
    )
    const reopened = openOfflineFixturePlan(directory, fixtureTrust)
    expect(reopened.inspect().phase).toBe('staged')
    expect(reopened.recoverInterrupted().stable.version).toBe('1.0.0')
  })

  it('only accepts exact pending ticket after a new release/profile check, with explicit rollback', () => {
    const { store, candidate } = fixtureStore()
    const ticket = store.stageFixture(candidate, recheck(candidate), profile, now)
    expect(() =>
      store.beginFixture(ticket, recheck(candidate, otherProfile), profile, now)
    ).toThrow('Update plan refused')
    store.beginFixture(ticket, recheck(candidate), profile, now)
    expect(() => store.finishFixture(ticket + '0', recheck(candidate), profile, now)).toThrow(
      'Update plan refused'
    )
    expect(store.finishFixture(ticket, recheck(candidate), profile, now).stable?.version).toBe(
      '1.1.0'
    )
    expect(store.rollbackFixture(true).stable?.version).toBe('1.0.0')
  })

  it('refuses revocation between stage, tentative and completion checks', () => {
    const { store, candidate } = fixtureStore()
    const ticket = store.stageFixture(candidate, recheck(candidate), profile, now)
    const revoked = { ...recheck(candidate), latest: null }
    expect(() => store.beginFixture(ticket, revoked, profile, now)).toThrow('Update plan refused')
    expect(store.inspect().phase).toBe('staged')
    store.beginFixture(ticket, recheck(candidate), profile, now)
    expect(() => store.finishFixture(ticket, revoked, profile, now)).toThrow('Update plan refused')
    expect(store.inspect().phase).toBe('tentative')
    expect(store.recoverInterrupted().stable.version).toBe('1.0.0')
  })

  it('refuses journal tampering, invalid artifact bytes and corrupted previous slot', () => {
    const { directory, store, previous, candidate } = fixtureStore()
    expect(() =>
      store.stageFixture(
        { ...candidate, fixture: Buffer.from('wrong').toString('base64') },
        recheck(candidate),
        profile,
        now
      )
    ).toThrow('Update plan refused')
    const ticket = store.stageFixture(candidate, recheck(candidate), profile, now)
    store.beginFixture(ticket, recheck(candidate), profile, now)
    const file = join(directory, 'plan.json')
    const state = JSON.parse(readFileSync(file, 'utf8'))
    state.stable.fixture = Buffer.from('wrong').toString('base64')
    writeFileSync(file, JSON.stringify(state))
    expect(() => openOfflineFixturePlan(directory, fixtureTrust).recoverInterrupted()).toThrow(
      'Update plan refused'
    )
    expect(previous.release.version).toBe('1.0.0')
  })
})
