// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readLookPictures } from './look-pictures'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'look-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('reads the emblem and the photos from the folder', () => {
  writeFileSync(join(folder, 'emblem.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(folder, 'kaanch.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
  expect(readLookPictures(folder)).toEqual({
    emblem: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
    kaanch: expect.stringMatching(/^data:image\/jpeg;base64,/)
  })
})

it('is empty without the folder', () => {
  expect(readLookPictures(join(folder, 'missing'))).toEqual({})
})

it('leaves out what is not a picture, is too large, or is a folder', () => {
  writeFileSync(join(folder, 'emblem.svg'), '<script>alert(1)</script>')
  writeFileSync(join(folder, 'kaanch.jpg'), Buffer.alloc(3 * 1024 * 1024 + 1, 0xff))
  mkdirSync(join(folder, 'graphite.png'))
  expect(readLookPictures(folder)).toEqual({})
})
