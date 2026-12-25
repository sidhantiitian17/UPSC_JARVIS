// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  createPhoneExportFlow,
  createPhoneMaterializer,
  isSameFolder,
  writeNewRevisionFile
} from './phone-revision-export'

const ref = { card_id: 1, revision: 'a'.repeat(64) }
const request = { cards: [ref], preview_digest: 'b'.repeat(64) }
const tsv =
  '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n"jarvis-id"\t"Q"\t"A"\t"2000-01-01"\t"Local source-linked recall"\n'
const receipt = {
  format: 'anki-tsv',
  preview_digest: request.preview_digest,
  file_sha256: createHash('sha256').update(tsv).digest('hex'),
  byte_count: Buffer.byteLength(tsv),
  tsv
}

it('native consent, chooser, fresh materialize in order; cancels or stale without write', async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'jarvis-phone-'))
  try {
    const output = join(dir, 'deck.tsv')
    const confirm = vi.fn(async () => true)
    const choose = vi.fn(async () => output)
    const materialize = vi.fn(async () => ({ status: 200, body: receipt }))
    const write = vi.fn(writeNewRevisionFile)
    const flow = createPhoneExportFlow({ confirm, choose, materialize, write })
    expect(await flow('window', { ...request, path: output })).toEqual({ kind: 'invalid' })
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockResolvedValueOnce(false)
    expect(await flow('window', request)).toEqual({ kind: 'cancelled' })
    expect(choose).not.toHaveBeenCalled()
    choose.mockResolvedValueOnce(null as unknown as string)
    expect(await flow('window', request)).toEqual({ kind: 'cancelled' })
    expect(materialize).not.toHaveBeenCalled()
    materialize.mockResolvedValueOnce({ status: 409, body: receipt })
    expect(await flow('window', request)).toEqual({ kind: 'stale' })
    expect(write).not.toHaveBeenCalled()
    expect(await flow('window', request)).toEqual({ kind: 'saved', path: output })
    expect(materialize).toHaveBeenLastCalledWith({ ...request, private_use: true })
    expect(await readFile(output, 'utf8')).toBe(tsv)
    expect(choose.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      materialize.mock.invocationCallOrder.at(-1)!
    )
    expect(await flow('window', request)).toEqual({ kind: 'exists' })
    expect(await readFile(output, 'utf8')).toBe(tsv)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('rejects corrupt receipts and never overwrites files or symlinks', async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'jarvis-phone-'))
  try {
    const output = join(dir, 'deck.tsv')
    const writer = vi.fn(writeNewRevisionFile)
    const flow = createPhoneExportFlow({
      confirm: async () => true,
      choose: async () => output,
      materialize: async () => ({
        status: 200,
        body: { ...receipt, file_sha256: 'f'.repeat(64) }
      }),
      write: writer
    })
    expect(await flow('window', request)).toEqual({ kind: 'error' })
    expect(writer).not.toHaveBeenCalled()
    await writeFile(output, 'owner sentinel')
    expect(await writeNewRevisionFile(output, Buffer.from(tsv))).toBe('exists')
    expect(await readFile(output, 'utf8')).toBe('owner sentinel')
    if (process.platform !== 'win32') {
      const link = join(dir, 'link.tsv')
      await symlink(output, link)
      expect(await writeNewRevisionFile(link, Buffer.from(tsv))).toBe('exists')
      expect(await readFile(output, 'utf8')).toBe('owner sentinel')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('materializes only over a fixed local endpoint with redirect refusal, never a selected path', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(receipt), { status: 200 }))
  const materialize = createPhoneMaterializer(
    'http://127.0.0.1:8765',
    'fixture-owner-token',
    fetcher as typeof fetch
  )
  expect(await materialize({ ...request, private_use: true })).toEqual({
    status: 200,
    body: receipt
  })
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'http://127.0.0.1:8765/review/phone-export/materialize',
    expect.objectContaining({
      redirect: 'error',
      method: 'POST',
      body: JSON.stringify({ ...request, private_use: true })
    })
  )
  expect(() =>
    createPhoneMaterializer(
      'https://external.invalid',
      'fixture-owner-token',
      fetcher as typeof fetch
    )
  ).toThrow()
  fetcher.mockRejectedValueOnce(new Error('redirect refused'))
  expect(await materialize({ ...request, private_use: true })).toEqual({ status: 502, body: null })
})

it('refuses network paths before any card text is read, on every system', async () => {
  for (const output of ['\\\\server\\share\\deck.tsv', '//server/share/deck.tsv', 'deck.tsv']) {
    const materialize = vi.fn(async () => ({ status: 200, body: receipt }))
    const write = vi.fn(async () => 'saved' as const)
    const flow = createPhoneExportFlow({
      confirm: async () => true,
      choose: async () => output,
      materialize,
      write
    })
    expect(await flow('window', request)).toEqual({ kind: 'invalid' })
    expect(materialize).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(await writeNewRevisionFile(output, Buffer.from(tsv))).toBe('invalid')
  }
})

it('on Windows a local folder is accepted in any case and a mapped network drive is not', () => {
  expect(isSameFolder('C:\\Users\\Asha\\Documents', 'c:\\users\\asha\\documents', 'win32')).toBe(
    true
  )
  expect(isSameFolder('E:\\', 'E:\\', 'win32')).toBe(true)
  // The real path of a mapped drive is the share, and that of a junction is its target.
  expect(isSameFolder('\\\\server\\share\\notes', 'Z:\\notes', 'win32')).toBe(false)
  expect(isSameFolder('D:\\elsewhere', 'C:\\link', 'win32')).toBe(false)
  expect(isSameFolder('/home/a', '/home/A', 'linux')).toBe(false)
})

it('Windows saves to a local drive letter', async () => {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  try {
    const write = vi.fn(async () => 'saved' as const)
    const flow = createPhoneExportFlow({
      confirm: async () => true,
      choose: async () => 'C:\\Study\\deck.tsv',
      materialize: async () => ({ status: 200, body: receipt }),
      write
    })
    expect(await flow('window', request)).toEqual({ kind: 'saved', path: 'C:\\Study\\deck.tsv' })
    expect(write).toHaveBeenCalledOnce()
  } finally {
    Object.defineProperty(process, 'platform', original)
  }
})

it('a drive without hard links gets an exclusive copy that never replaces a file', async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'jarvis-phone-'))
  try {
    const noLinks = vi.fn(async () => {
      throw Object.assign(new Error('not supported'), { code: 'EPERM' })
    })
    const output = join(dir, 'deck.tsv')
    expect(await writeNewRevisionFile(output, Buffer.from(tsv), '.tsv', noLinks)).toBe('saved')
    expect(await readFile(output, 'utf8')).toBe(tsv)
    expect(await writeNewRevisionFile(output, Buffer.from('other'), '.tsv', noLinks)).toBe('exists')
    expect(await readFile(output, 'utf8')).toBe(tsv)
    expect(await readdir(dir)).toEqual(['deck.tsv'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('saves an Anki deck only when it is the reviewed one', async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'jarvis-phone-'))
  try {
    const bytes = Buffer.from('PK\u0003\u0004 fixture deck', 'latin1')
    const deck = {
      format: 'anki-apkg',
      preview_digest: request.preview_digest,
      file_sha256: createHash('sha256').update(bytes).digest('hex'),
      byte_count: bytes.length,
      apkg_base64: bytes.toString('base64')
    }
    const output = join(dir, 'deck.apkg')
    const choose = vi.fn(async () => output)
    const materialize = vi.fn(async (): Promise<{ status: number; body: unknown }> => ({
      status: 200,
      body: deck
    }))
    const flow = createPhoneExportFlow({
      extension: '.apkg',
      confirm: async () => true,
      choose,
      materialize,
      write: writeNewRevisionFile
    })
    choose.mockResolvedValueOnce(join(dir, 'deck.tsv'))
    expect(await flow('window', request)).toEqual({ kind: 'invalid' })
    for (const body of [
      receipt,
      { ...deck, preview_digest: 'c'.repeat(64) },
      { ...deck, byte_count: 1 },
      { ...deck, apkg_base64: Buffer.from('text').toString('base64') }
    ]) {
      materialize.mockResolvedValueOnce({ status: 200, body })
      expect(await flow('window', request)).toEqual({ kind: 'error' })
    }
    expect(await readdir(dir)).toEqual([])
    expect(await flow('window', request)).toEqual({ kind: 'saved', path: output })
    expect(await readFile(output)).toEqual(bytes)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
