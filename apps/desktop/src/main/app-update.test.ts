// @vitest-environment node

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  canonicalInstallerPath,
  createUpdateFlow,
  lookupStableRelease,
  type StableRelease,
  verifyInstaller,
  verifyInstallerEvidence
} from './app-update'

const body = Buffer.from('synthetic Windows installer, not executable')
const hash = createHash('sha256').update(body).digest('hex')
const repo = 'https://github.com/sidhantiitian17/UPSC_JARVIS/releases'
const endpoint = 'https://api.github.com/repos/sidhantiitian17/UPSC_JARVIS/releases/latest'
const version = '1.2.3'
const filename = `UPSC-JARVIS-${version}-setup.exe`
const release: StableRelease = { version, asset: { size: body.length, sha256: hash } }
type MetadataFixture = {
  draft: boolean
  prerelease: boolean
  tag_name: string
  html_url: string
  assets: {
    state: string
    name: string
    size: number
    digest: string
    browser_download_url: string
  }[]
}
const metadata = (): MetadataFixture => ({
  draft: false,
  prerelease: false,
  tag_name: `v${version}`,
  html_url: `${repo}/tag/v${version}`,
  assets: [
    {
      state: 'uploaded',
      name: filename,
      size: body.length,
      digest: `sha256:${hash}`,
      browser_download_url: `${repo}/download/v${version}/${filename}`
    }
  ]
})
const respond = (value: unknown): Mock<typeof fetch> =>
  vi.fn<typeof fetch>().mockResolvedValue(Response.json(value))
const tempPaths: string[] = []

async function tempFile(name = 'download.exe', data: Buffer = body): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-update-fake-'))
  tempPaths.push(directory)
  const path = join(directory, name)
  await writeFile(path, data)
  return path
}

afterEach(async () => {
  await Promise.all(tempPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('official release metadata', () => {
  it('pins the repo request, forbids redirects and binds exactly one named asset and digest', async () => {
    const fetcher = respond(metadata())
    expect(await lookupStableRelease('1.0.0', fetcher)).toEqual({ kind: 'available', release })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(fetcher).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({
        redirect: 'error',
        signal: expect.any(AbortSignal)
      })
    )
  })

  it('compares stable versions numerically without offering a downgrade', async () => {
    expect(await lookupStableRelease('1.10.0', respond(metadata()))).toEqual({ kind: 'current' })
    expect(await lookupStableRelease(version, respond(metadata()))).toEqual({ kind: 'current' })
    const fetcher = respond(metadata())
    expect(await lookupStableRelease('1.0.0-alpha', fetcher)).toEqual({ kind: 'unsupported' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([
    { prerelease: true },
    { draft: true },
    { tag_name: 'v01.2.3' },
    { html_url: 'https://untrusted.invalid/release' },
    { assets: [] }
  ])('rejects untrusted release evidence (%j)', async (patch) => {
    expect(await lookupStableRelease('1.0.0', respond({ ...metadata(), ...patch }))).toEqual({
      kind: 'unavailable'
    })
  })

  it.each([
    { digest: null },
    { digest: 'md5:000' },
    { size: -1 },
    { name: 'other.exe' },
    { state: 'new' },
    { browser_download_url: `${repo}/download/v9.9.9/${filename}` }
  ])('rejects incomplete or misbound release asset (%j)', async (patch) => {
    const value = { ...metadata(), assets: [{ ...metadata().assets[0], ...patch }] }
    expect(await lookupStableRelease('1.0.0', respond(value))).toEqual({ kind: 'unavailable' })
  })

  it('rejects duplicate installer candidates even if one has a valid digest', async () => {
    const data = metadata()
    data.assets.push({ ...data.assets[0], digest: 'broken' })
    expect(await lookupStableRelease('1.0.0', respond(data))).toEqual({ kind: 'unavailable' })
  })

  it('rejects non-OK, oversized, and malformed responses without leaking their content', async () => {
    for (const res of [
      new Response('PRIVATE RESPONSE', { status: 503 }),
      new Response('PRIVATE INVALID JSON'),
      new Response(' '.repeat(512 * 1024 + 1))
    ]) {
      expect(
        await lookupStableRelease('1.0.0', vi.fn<typeof fetch>().mockResolvedValue(res))
      ).toEqual({ kind: 'unavailable' })
    }
  })
})

describe('Windows installer path evidence', () => {
  const normal = 'C:\\Users\\Long Profile\\Temp\\download.exe'
  const alias = 'C:\\Users\\LONGPR~1\\Temp\\download.exe'
  type FixtureStat = {
    dev: bigint
    ino: bigint
    isFile(): boolean
    isDirectory(): boolean
    isSymbolicLink(): boolean
  }
  function componentStats(
    overrides: Record<string, { ino?: bigint; link?: boolean; file?: boolean }> = {}
  ): Mock<(path: string) => Promise<FixtureStat>> {
    const identities: Record<string, bigint> = {
      'C:\\Users': 1n,
      'C:\\Users\\Long Profile': 2n,
      'C:\\Users\\LONGPR~1': 2n,
      'C:\\Users\\Long Profile\\Temp': 3n,
      'C:\\Users\\LONGPR~1\\Temp': 3n,
      [normal]: 4n,
      [alias]: 4n
    }
    return vi.fn(async (path: string) => {
      const change = overrides[path]
      if (!(path in identities)) throw new Error('fixture path not present')
      const file = change?.file ?? path.endsWith('.exe')
      return {
        dev: 1n,
        ino: change?.ino ?? identities[path],
        isFile: () => file,
        isDirectory: () => !file,
        isSymbolicLink: () => change?.link ?? false
      }
    })
  }

  it('accepts a short-name spelling only when every resolved component has the same identity', async () => {
    const stat = componentStats()
    expect(await canonicalInstallerPath(alias, normal, 'win32', stat)).toBe(true)
    expect(stat).toHaveBeenCalledWith('C:\\Users\\LONGPR~1')
    expect(stat).toHaveBeenCalledWith('C:\\Users\\Long Profile')
  })

  it('rejects an apparent short alias with different or unavailable identity', async () => {
    for (const ino of [5n, 0n]) {
      expect(
        await canonicalInstallerPath(
          alias,
          normal,
          'win32',
          componentStats({
            'C:\\Users\\LONGPR~1': { ino }
          })
        )
      ).toBe(false)
    }
  })

  it('refuses a junction/reparse-as-link even if its target identity is claimed equal', async () => {
    expect(
      await canonicalInstallerPath(
        alias,
        normal,
        'win32',
        componentStats({
          'C:\\Users\\LONGPR~1': { link: true }
        })
      )
    ).toBe(false)
    expect(
      await canonicalInstallerPath(
        normal,
        normal,
        'win32',
        componentStats({
          'C:\\Users\\Long Profile\\Temp': { link: true }
        })
      )
    ).toBe(false)
  })

  it('rejects a different drive, sibling spelling or changed tree even with equal file bytes', async () => {
    for (const target of [
      'D:\\Users\\Long Profile\\Temp\\download.exe',
      'C:\\Users\\Long Profile\\Other\\download.exe',
      'C:\\Users\\Long Profile\\Temp\\nested\\download.exe'
    ])
      expect(await canonicalInstallerPath(alias, target, 'win32', componentStats())).toBe(false)
  })
})

describe('local artifact verifier', () => {
  it('checks the bytes not just the filename, and refuses directories and relative paths', async () => {
    const path = await tempFile()
    // Preserve the original positive assertion and make a hosted failure diagnostic non-sensitive.
    expect(await verifyInstallerEvidence(path, release.asset)).toBe('verified')
    expect(await verifyInstaller(path, release.asset)).toBe(true)
    expect(await verifyInstaller('download.exe', release.asset)).toBe(false)
    expect(await verifyInstaller(await tempFile('download.zip'), release.asset)).toBe(false)
    expect(
      await verifyInstaller(await tempFile('other.exe', Buffer.alloc(body.length)), release.asset)
    ).toBe(false)
    const directory = join(tempPaths[0], 'folder.exe')
    await mkdir(directory)
    expect(await verifyInstaller(directory, release.asset)).toBe(false)
  })

  it('refuses a real redirected parent directory (junction on Windows)', async () => {
    const path = await tempFile()
    const ownerFolder = await mkdtemp(join(tmpdir(), 'jarvis-update-parent-fixture-'))
    tempPaths.push(ownerFolder)
    const link = join(ownerFolder, 'redirect')
    await symlink(dirname(path), link, process.platform === 'win32' ? 'junction' : 'dir')
    expect(await verifyInstaller(join(link, 'download.exe'), release.asset)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a symlink rather than following it',
    async () => {
      const path = await tempFile()
      const link = join(tempPaths[0], 'link.exe')
      await symlink(path, link)
      expect(await verifyInstaller(link, release.asset)).toBe(false)
    }
  )
})

class Fixture {
  readonly owner = {}
  private clock = 120_000
  readonly dependencies = {
    now: (): number => this.clock,
    canUse: vi.fn(() => true),
    profileIdentity: vi.fn<() => string | null>(() => 'fixture-profile'),
    lookup: vi.fn().mockResolvedValue({ kind: 'available', release }),
    pick: vi.fn().mockResolvedValue('/fixture/installer.exe'),
    verify: vi.fn().mockResolvedValue(true),
    backup: vi.fn().mockResolvedValue({ kind: 'saved', left_out: 0, path: 'fixture-backup.zip' })
  }
  readonly app = createUpdateFlow(this.dependencies)
  readonly setTime = (ms: number): void => {
    this.clock = ms
  }
}

describe('owner preparation before manual update', () => {
  it('does nothing without a fresh check from the same window', async () => {
    const { owner, app, dependencies, setTime } = new Fixture()
    expect((await app.prepare(owner)).kind).toBe('check_required')
    expect(await app.check(owner)).toEqual({ kind: 'available', version })
    expect((await app.prepare({})).kind).toBe('check_required')
    setTime(120_000 + 15 * 60_000)
    expect((await app.prepare(owner)).kind).toBe('check_required')
    expect(dependencies.pick).not.toHaveBeenCalled()
  })

  it('cannot use a successful candidate after a failed recheck', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    dependencies.lookup.mockResolvedValueOnce({ kind: 'unavailable' })
    expect((await app.check(owner)).kind).toBe('unavailable')
    expect((await app.prepare(owner)).kind).toBe('check_required')
    expect(dependencies.pick).not.toHaveBeenCalled()
  })

  it('does not describe a saved backup against an expired release as ready', async () => {
    const { owner, app, dependencies, setTime } = new Fixture()
    await app.check(owner)
    dependencies.backup.mockImplementationOnce(async () => {
      setTime(120_000 + 15 * 60_000)
      return { kind: 'saved', left_out: 0, path: 'private-data.zip' }
    })
    expect((await app.prepare(owner)).kind).toBe('expired_after_backup')
    expect(dependencies.backup).toHaveBeenCalledOnce()
  })

  it('refuses a changed active study profile before a backup starts', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    dependencies.pick.mockImplementationOnce(async () => {
      dependencies.profileIdentity.mockReturnValue('other-profile')
      return '/fixture/installer.exe'
    })
    expect((await app.prepare(owner)).kind).toBe('profile_changed')
    expect(dependencies.backup).not.toHaveBeenCalled()
  })

  it('does not present a saved copy of another profile as readiness', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    dependencies.backup.mockImplementationOnce(async () => {
      dependencies.profileIdentity.mockReturnValue('other-profile')
      return { kind: 'saved', left_out: 0, path: 'fixture.zip' }
    })
    expect((await app.prepare(owner)).kind).toBe('profile_changed_after_backup')
  })

  it('does not open a backup workflow on cancellation or mismatch', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    dependencies.pick.mockResolvedValueOnce(null)
    expect((await app.prepare(owner)).kind).toBe('cancelled')
    dependencies.verify.mockResolvedValueOnce(false)
    expect((await app.prepare(owner)).kind).toBe('mismatch')
    expect(dependencies.backup).not.toHaveBeenCalled()
  })

  it('checks the same bytes both before and after backup, emits no local paths and does not reuse the check', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    expect(await app.prepare(owner)).toEqual({ kind: 'verified_with_backup', version })
    expect(dependencies.verify.mock.calls).toEqual([
      ['/fixture/installer.exe', release.asset],
      ['/fixture/installer.exe', release.asset]
    ])
    expect(dependencies.backup).toHaveBeenCalledOnce()
    expect(dependencies.verify.mock.invocationCallOrder[0]).toBeLessThan(
      dependencies.backup.mock.invocationCallOrder[0]
    )
    expect(dependencies.verify.mock.invocationCallOrder[1]).toBeGreaterThan(
      dependencies.backup.mock.invocationCallOrder[0]
    )
    expect((await app.prepare(owner)).kind).toBe('check_required')
  })

  it('distinguishes incomplete, failed, cancelled backups and changed installer bytes', async () => {
    const { owner, app, dependencies } = new Fixture()
    for (const [receipt, expected] of [
      [{ kind: 'saved', left_out: 1 }, 'incomplete_backup'],
      [{ kind: 'error' }, 'backup_failed'],
      [{ kind: 'cancelled' }, 'cancelled']
    ] as const) {
      await app.check(owner)
      dependencies.backup.mockResolvedValueOnce(receipt)
      expect((await app.prepare(owner)).kind).toBe(expected)
    }
    await app.check(owner)
    dependencies.verify.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect((await app.prepare(owner)).kind).toBe('changed_after_backup')
  })

  it('refuses overlapping actions and withdrawal of owner window eligibility', async () => {
    const { owner, app, dependencies } = new Fixture()
    await app.check(owner)
    dependencies.pick.mockImplementationOnce(async () => {
      expect((await app.check(owner)).kind).toBe('busy')
      dependencies.canUse.mockReturnValue(false)
      return '/fixture/installer.exe'
    })
    expect((await app.prepare(owner)).kind).toBe('cancelled')
    expect(dependencies.verify).not.toHaveBeenCalled()
    expect(dependencies.backup).not.toHaveBeenCalled()
  })
})
