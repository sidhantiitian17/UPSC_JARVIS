import {
  link,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { previewLocalDocumentInbox } from './local-document-inbox'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), 'jarvis-document-inbox-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('previewLocalDocumentInbox', () => {
  it('shows a basename and size once for identical PDFs, no nested paths or invalid files', async () => {
    const pdf = '%PDF-1.7\nhello'
    for (const name of ['a.pdf', 'b.PDF']) await writeFile(join(dir, name), pdf)
    await writeFile(join(dir, 'fake.pdf'), 'not pdf')
    await writeFile(join(dir, 'secret.txt'), pdf)
    const nested = join(dir, 'nested')
    await mkdir(nested)
    await writeFile(join(nested, 'nested.pdf'), pdf + 'nested')
    const result = await previewLocalDocumentInbox(dir)
    expect(result).toMatchObject({ status: 'ok', duplicateCount: 1, limited: false })
    if (result.status !== 'ok') throw new Error('preview failed')
    expect(result.documents).toHaveLength(1)
    expect(result.documents[0]).toEqual({
      name: expect.stringMatching(/^[ab]\.pdf$/i),
      bytes: pdf.length
    })
    expect(JSON.stringify(result)).not.toContain(dir)
  })

  it.skipIf(process.platform === 'win32')(
    'refuses roots and files reached through symlinks',
    async () => {
      const real = join(dir, 'real')
      const alias = join(dir, 'alias')
      await mkdir(real)
      await writeFile(join(real, 'private.pdf'), '%PDF-1.7\nprivate')
      await symlink(real, alias, 'dir')
      await symlink(join(real, 'private.pdf'), join(dir, 'alias.pdf'))
      await link(join(real, 'private.pdf'), join(dir, 'hardlink.pdf'))
      expect(await previewLocalDocumentInbox(alias)).toEqual({ status: 'unavailable' })
      expect(await previewLocalDocumentInbox(dir)).toMatchObject({ status: 'ok', documents: [] })
    }
  )

  it('does not expose where an unavailable directory was located', async () => {
    expect(await previewLocalDocumentInbox(join(dir, 'missing'))).toEqual({ status: 'unavailable' })
  })

  it('marks an oversized PDF skipped without exposing its metadata', async () => {
    const large = join(dir, 'oversized.pdf')
    await writeFile(large, '%PDF-1.7')
    await truncate(large, 16 * 1024 * 1024 + 1)
    expect(await previewLocalDocumentInbox(dir)).toMatchObject({
      status: 'ok',
      documents: [],
      limited: true
    })
  })

  it('limits enumeration without descending into other folders', async () => {
    for (let i = 0; i < 130; i++) await writeFile(join(dir, `irrelevant-${i}.txt`), '')
    expect(await previewLocalDocumentInbox(dir)).toMatchObject({
      status: 'ok',
      documents: [],
      limited: true
    })
  })
})

describe('LocalDocumentInboxSession', () => {
  it('checks for files added after start and revokes when the folder is replaced', async () => {
    const { createLocalDocumentInboxSession } = await import('./local-document-inbox')
    const inbox = createLocalDocumentInboxSession()
    const folder = join(dir, 'watch')
    await mkdir(folder)
    expect(await inbox.start(async () => folder)).toMatchObject({ status: 'ok', documents: [] })
    await writeFile(join(folder, 'saved.pdf'), '%PDF-1.7\nsaved')
    expect(await inbox.refresh()).toMatchObject({
      status: 'ok',
      documents: [{ name: 'saved.pdf' }]
    })
    await rename(folder, join(dir, 'original'))
    await mkdir(folder)
    await writeFile(join(folder, 'other.pdf'), '%PDF-1.7\nother')
    expect(await inbox.refresh()).toEqual({ status: 'unavailable' })
    expect(await inbox.refresh()).toEqual({ status: 'cancelled' })
  })

  it('does not reread unchanged files; only new or changed identities are opened', async () => {
    const { createLocalDocumentInboxSession } = await import('./local-document-inbox')
    const openFile = vi.fn(open)
    const inbox = createLocalDocumentInboxSession(openFile)
    const existing = join(dir, 'old.pdf')
    const arriving = join(dir, 'new.pdf')
    await writeFile(existing, '%PDF-1.7\nold')
    await inbox.start(async () => dir)
    expect(openFile).toHaveBeenCalledTimes(1)
    await inbox.refresh()
    expect(openFile).toHaveBeenCalledTimes(1)
    await writeFile(arriving, '%PDF-1.7\nnew')
    expect(await inbox.refresh()).toMatchObject({
      status: 'ok',
      documents: [{ name: 'new.pdf' }, { name: 'old.pdf' }]
    })
    expect(openFile.mock.calls.map(([name]) => name)).toEqual([existing, arriving])
    await writeFile(existing, '%PDF-1.7\nnow longer')
    await inbox.refresh()
    expect(openFile.mock.calls.map(([name]) => name)).toEqual([existing, arriving, existing])
    inbox.stop()
    await inbox.start(async () => dir)
    expect(openFile).toHaveBeenCalledTimes(5)
  })

  it('pauses background refresh and suppresses an in-flight result after stop', async () => {
    const { createLocalDocumentInboxSession } = await import('./local-document-inbox')
    const inbox = createLocalDocumentInboxSession()
    await writeFile(join(dir, 'notes.pdf'), '%PDF-1.7\nnotes')
    expect(await inbox.start(async () => dir)).toMatchObject({ status: 'ok' })
    expect(await inbox.refresh(() => false)).toEqual({ status: 'busy' })
    const pending = inbox.refresh()
    inbox.stop()
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(await inbox.refresh()).toEqual({ status: 'cancelled' })
  })

  it('invalidates a pending folder picker before any preview can be published', async () => {
    const { createLocalDocumentInboxSession } = await import('./local-document-inbox')
    const inbox = createLocalDocumentInboxSession()
    let picked!: (folder: string) => void
    const pickedFolder = new Promise<string>((resolve) => {
      picked = resolve
    })
    const start = inbox.start(() => pickedFolder)
    inbox.stop()
    picked(dir)
    expect(await start).toEqual({ status: 'cancelled' })
    expect(await inbox.refresh()).toEqual({ status: 'cancelled' })
  })
})

it('rejects missing and same-origin embedded frames', async () => {
  const { isLocalDocumentInboxMainFrame } = await import('./local-document-inbox')
  const main = { url: 'file:///renderer/index.html' }
  expect(isLocalDocumentInboxMainFrame(main, main)).toBe(true)
  expect(isLocalDocumentInboxMainFrame({ ...main }, main)).toBe(false)
  expect(isLocalDocumentInboxMainFrame(null, null)).toBe(false)
})
