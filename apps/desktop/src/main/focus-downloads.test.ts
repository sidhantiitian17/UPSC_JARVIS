// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  DownloadStore,
  isPdfUrl,
  sanitizeDownloadName,
  uniqueDownloadPath
} from './focus-downloads'
import type { FocusDownload } from '@jarvis/shared'

it('makes a safe file name out of whatever the site suggested', () => {
  expect(sanitizeDownloadName('../../etc/passwd')).toBe('passwd')
  expect(sanitizeDownloadName('C:\\Users\\x\\paper.pdf')).toBe('paper.pdf')
  expect(sanitizeDownloadName('a<b>c:d.pdf')).toBe('a_b_c_d.pdf')
  expect(sanitizeDownloadName('...hidden')).toBe('hidden')
  expect(sanitizeDownloadName('', 'https://upsc.gov.in/sites/GS%20Paper%20I.pdf')).toBe(
    'GS Paper I.pdf'
  )
  expect(sanitizeDownloadName('')).toBe('download')
  expect(sanitizeDownloadName('x'.repeat(200) + '.pdf')).toHaveLength(120)
})

it('recognises PDF addresses', () => {
  expect(isPdfUrl('https://upsc.gov.in/paper.PDF?download=1')).toBe(true)
  expect(isPdfUrl('https://upsc.gov.in/paper.pdf.html')).toBe(false)
  expect(isPdfUrl('not a url')).toBe(false)
})

it('never overwrites a file that is already there', () => {
  const taken = new Set(['/dl/paper.pdf', '/dl/paper (1).pdf'])
  expect(uniqueDownloadPath('/dl', 'paper.pdf', (path) => taken.has(path))).toBe(
    join('/dl', 'paper (2).pdf')
  )
  expect(uniqueDownloadPath('/dl', 'new.zip', () => false)).toBe(join('/dl', 'new.zip'))
})

const record = (patch: Partial<FocusDownload> = {}): FocusDownload => ({
  id: 'dl-1',
  name: 'paper.pdf',
  path: '/dl/paper.pdf',
  url: 'https://upsc.gov.in/paper.pdf',
  state: 'completed',
  received: 10,
  total: 10,
  startedAt: 1,
  isPdf: true,
  ...patch
})

it('keeps the downloads list across a restart and marks unfinished ones interrupted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-downloads-'))
  const index = join(dir, 'index.json')
  const store = new DownloadStore(join(dir, 'files'), index)
  store.add(record())
  store.add(record({ id: 'dl-2', name: 'half.zip', state: 'progressing', isPdf: false }))
  store.update('dl-1', { received: 10 })

  const reopened = new DownloadStore(join(dir, 'files'), index)
  expect(reopened.list().map((item) => [item.name, item.state])).toEqual([
    ['half.zip', 'interrupted'],
    ['paper.pdf', 'completed']
  ])
  expect(reopened.clearFinished()).toEqual([])
  expect(new DownloadStore(join(dir, 'files'), index).list()).toEqual([])
})

it('survives a corrupt downloads index', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-downloads-'))
  const index = join(dir, 'index.json')
  writeFileSync(index, 'not json')
  expect(new DownloadStore(dir, index).list()).toEqual([])
})
