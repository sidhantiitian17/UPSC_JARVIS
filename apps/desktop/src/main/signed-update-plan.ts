import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { resolve, join } from 'node:path'
import type { StableRelease } from './app-update'
import type { ManifestVerifier } from './signed-update-manifest'

/**
 * Non-executing, single-writer simulation only. Fixtures are data in a bounded
 * journal, never executable paths. Not an installer, privileged helper, or
 * production rollback. No renderer or network entry point.
 */
export type VerifiedSlot = Readonly<{
  release: StableRelease
  manifest: string
  signature: string
  fixture: string
}>

type FreshCheck = {
  latest: StableRelease | null
  checkedAt: number
  profileIdentity: string
}

type Phase = 'stable' | 'staged' | 'tentative'
type Journal = {
  schema: 1
  phase: Phase
  stable: VerifiedSlot
  previous: VerifiedSlot | null
  pending: { slot: VerifiedSlot; ticket: string; profileIdentity: string } | null
}
type Status = { phase: Phase; stable: { version: string }; previous: { version: string } | null }
type Plan = {
  seedFixture: (slot: VerifiedSlot) => Status
  inspect: () => Status
  stageFixture: (slot: VerifiedSlot, check: FreshCheck, profile: string, now: number) => string
  beginFixture: (ticket: string, check: FreshCheck, profile: string, now: number) => Status
  finishFixture: (ticket: string, check: FreshCheck, profile: string, now: number) => Status
  rollbackFixture: (explicitFixtureConfirmation: boolean) => Status
  recoverInterrupted: () => Status
}

const MAX_FIXTURE_BYTES = 1024 * 1024
const MAX_JOURNAL_BYTES = 5 * 1024 * 1024
const HEX = /^[0-9a-f]{64}$/
const FRESH_MS = 15 * 60_000

function insist(condition: unknown): asserts condition {
  if (!condition) throw new Error('Update plan refused')
}

function sameRelease(a: StableRelease | null, b: StableRelease): boolean {
  return (
    a !== null &&
    a.version === b.version &&
    a.asset.size === b.asset.size &&
    a.asset.sha256 === b.asset.sha256
  )
}

function newer(candidate: string, installed: string): boolean {
  const old = installed.split('.').map(Number)
  for (const [index, part] of candidate.split('.').map(Number).entries()) {
    if (part !== old[index]) return part > old[index]
  }
  return false
}

function decode(value: string, max: number): Buffer {
  insist(typeof value === 'string' && value.length <= Math.ceil(max / 3) * 4)
  const decoded = Buffer.from(value, 'base64')
  insist(decoded.byteLength <= max && decoded.toString('base64') === value)
  return decoded
}

function checkSlot(slot: VerifiedSlot, verifier: ManifestVerifier): void {
  const manifest = decode(slot.manifest, 4096)
  const signature = decode(slot.signature, 64)
  const fixture = decode(slot.fixture, MAX_FIXTURE_BYTES)
  insist(verifier(manifest, signature, slot.release))
  insist(
    fixture.byteLength === slot.release.asset.size &&
      createHash('sha256').update(fixture).digest('hex') === slot.release.asset.sha256
  )
}

function status(journal: Journal): Status {
  return {
    phase: journal.phase,
    stable: { version: journal.stable.release.version },
    previous: journal.previous ? { version: journal.previous.release.version } : null
  }
}

function fresh(slot: VerifiedSlot, check: FreshCheck, profile: string, now: number): void {
  // The caller must obtain an explicit fresh official recheck at every future
  // boundary. A stale, removed or replaced release cannot use a cached digest.
  insist(
    HEX.test(profile) &&
      check.profileIdentity === profile &&
      Number.isFinite(now) &&
      Number.isFinite(check.checkedAt) &&
      check.checkedAt >= 0 &&
      now >= check.checkedAt &&
      now - check.checkedAt < FRESH_MS &&
      sameRelease(check.latest, slot.release)
  )
}

/** Failure injection is exclusively for the offline process-interruption fixture. */
export function openOfflineFixturePlan(
  directory: string,
  fixtureVerifier: ManifestVerifier,
  beforePublish?: () => void
): Plan {
  const root = resolve(directory)
  try {
    const actual = realpathSync(root)
    const sameRoot =
      process.platform === 'win32' ? actual.toLowerCase() === root.toLowerCase() : actual === root
    insist(lstatSync(root).isDirectory() && sameRoot)
  } catch {
    throw new Error('Update plan refused')
  }
  const path = join(root, 'plan.json')
  function validate(journal: Journal): Journal {
    insist(
      journal && journal.schema === 1 && ['stable', 'staged', 'tentative'].includes(journal.phase)
    )
    checkSlot(journal.stable, fixtureVerifier)
    if (journal.previous !== null) checkSlot(journal.previous, fixtureVerifier)
    if (journal.phase === 'stable') insist(journal.pending === null)
    else {
      insist(
        journal.pending &&
          HEX.test(journal.pending.ticket) &&
          HEX.test(journal.pending.profileIdentity)
      )
      checkSlot(journal.pending.slot, fixtureVerifier)
      insist(newer(journal.pending.slot.release.version, journal.stable.release.version))
    }
    return journal
  }

  function read(): Journal | null {
    try {
      const info = lstatSync(path)
      insist(info.isFile() && info.size <= MAX_JOURNAL_BYTES)
      const bytes = readFileSync(path)
      insist(bytes.length <= MAX_JOURNAL_BYTES)
      return validate(JSON.parse(bytes.toString('utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      // Internal fixture diagnostics; this module is not an IPC handler.
      throw new Error('Update plan refused', { cause: error })
    }
  }

  function existing(): Journal {
    const journal = read()
    insist(journal)
    return journal
  }

  function publish(journal: Journal): Status {
    validate(journal)
    const bytes = Buffer.from(JSON.stringify(journal))
    insist(bytes.length <= MAX_JOURNAL_BYTES)
    const temp = join(root, `plan-${randomBytes(16).toString('hex')}.tmp`)
    let owned = false
    try {
      const fd = openSync(temp, 'wx', 0o600)
      owned = true
      try {
        writeFileSync(fd, bytes)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      beforePublish?.()
      // Same-directory rename: process-interruption fixture only, not proof of
      // power-loss durability or Windows filesystem replacement semantics.
      renameSync(temp, path)
      owned = false
      return status(journal)
    } catch {
      throw new Error('Update plan refused')
    } finally {
      if (owned) rmSync(temp, { force: true })
    }
  }

  function matched(
    journal: Journal,
    phase: Phase,
    ticket: string,
    check: FreshCheck,
    profile: string,
    now: number
  ): NonNullable<Journal['pending']> {
    const pending = journal.pending
    insist(
      journal.phase === phase &&
        pending &&
        pending.ticket === ticket &&
        pending.profileIdentity === profile
    )
    fresh(pending.slot, check, profile, now)
    return pending
  }

  return {
    seedFixture(slot) {
      insist(read() === null)
      return publish({ schema: 1, phase: 'stable', stable: slot, previous: null, pending: null })
    },
    inspect() {
      return status(existing())
    },
    stageFixture(slot, check, profile, now) {
      const journal = existing()
      insist(journal.phase === 'stable')
      checkSlot(slot, fixtureVerifier)
      insist(newer(slot.release.version, journal.stable.release.version))
      fresh(slot, check, profile, now)
      const ticket = randomBytes(32).toString('hex')
      publish({ ...journal, phase: 'staged', pending: { slot, ticket, profileIdentity: profile } })
      return ticket
    },
    beginFixture(ticket, check, profile, now) {
      const journal = existing()
      matched(journal, 'staged', ticket, check, profile, now)
      return publish({ ...journal, phase: 'tentative' })
    },
    finishFixture(ticket, check, profile, now) {
      // Calling this method is an explicit synthetic completion signal only.
      // No production health check or process receipt is available.
      const journal = existing()
      const pending = matched(journal, 'tentative', ticket, check, profile, now)
      return publish({
        ...journal,
        phase: 'stable',
        stable: pending.slot,
        previous: journal.stable,
        pending: null
      })
    },
    rollbackFixture(explicitFixtureConfirmation) {
      const journal = existing()
      insist(explicitFixtureConfirmation === true && journal.phase === 'stable' && journal.previous)
      return publish({ ...journal, stable: journal.previous, previous: null })
    },
    recoverInterrupted() {
      const journal = existing()
      return journal.phase === 'stable'
        ? status(journal)
        : publish({ ...journal, phase: 'stable', pending: null })
    }
  }
}
