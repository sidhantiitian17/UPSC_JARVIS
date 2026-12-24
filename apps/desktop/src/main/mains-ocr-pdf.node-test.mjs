import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPickedMainsOcrPdf } from './mains-ocr-pdf.ts'

test('native OCR read returns only bounded selected PDF bytes, not the path', async () => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'ocr-pick-'))
  try {
    const pdf = join(dir, 'fixture.pdf')
    const content = '%PDF-1.7\nsynthetic fixture, not parsed here'
    await writeFile(pdf, content)
    assert.deepEqual(await readPickedMainsOcrPdf(pdf), {
      kind: 'selected',
      pdf_base64: Buffer.from(content).toString('base64')
    })
    await writeFile(join(dir, 'bad.pdf'), 'not a pdf')
    assert.deepEqual(await readPickedMainsOcrPdf(join(dir, 'bad.pdf')), { kind: 'invalid' })
    await writeFile(join(dir, 'text.txt'), content)
    assert.deepEqual(await readPickedMainsOcrPdf(join(dir, 'text.txt')), { kind: 'invalid' })
    await mkdir(join(dir, 'folder.pdf'))
    assert.deepEqual(await readPickedMainsOcrPdf(join(dir, 'folder.pdf')), { kind: 'invalid' })
    await truncate(pdf, 8 * 1024 * 1024 + 1)
    assert.deepEqual(await readPickedMainsOcrPdf(pdf), { kind: 'invalid' })
    assert.deepEqual(await readPickedMainsOcrPdf('relative.pdf'), { kind: 'invalid' })
    if (process.platform !== 'win32') {
      await symlink(pdf, join(dir, 'alias.pdf'))
      assert.deepEqual(await readPickedMainsOcrPdf(join(dir, 'alias.pdf')), { kind: 'invalid' })
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
