// @vitest-environment node
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { addLookPictures, readLookPictures } from './look-pictures'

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

it('copies picked files under the names the looks use, one for each look', () => {
  const from = join(folder, 'Downloads')
  const look = join(folder, 'look')
  mkdirSync(from)
  mkdirSync(look)
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
  writeFileSync(join(look, 'emblem.png'), Buffer.from('.PNG old', 'latin1'))
  writeFileSync(join(from, 'emblem.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(from, 'Kaanch (1).jpeg'), jpg)
  writeFileSync(join(from, 'graphite.jpg'), 'not a picture')
  writeFileSync(join(from, 'holiday.jpg'), jpg)
  const picked = ['emblem.svg', 'Kaanch (1).jpeg', 'graphite.jpg', 'holiday.jpg']
  expect(
    addLookPictures(
      look,
      picked.map((name) => join(from, name))
    )
  ).toEqual(['graphite.jpg', 'holiday.jpg'])
  expect(readdirSync(look).sort()).toEqual(['emblem.svg', 'kaanch.jpg'])
  expect(Object.keys(readLookPictures(look))).toEqual(['emblem', 'kaanch'])
})

it('keeps a picture that is picked from the folder itself', () => {
  writeFileSync(join(folder, 'emblem.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  expect(addLookPictures(folder, [join(folder, 'emblem.svg')])).toEqual([])
  expect(readdirSync(folder)).toEqual(['emblem.svg'])
})

it('falls back to the pictures bundled with the package, and picked files win', () => {
  const bundled = join(folder, 'bundled')
  const picked = join(folder, 'picked')
  mkdirSync(bundled)
  mkdirSync(picked)
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
  writeFileSync(join(bundled, 'graphite.jpg'), jpg)
  writeFileSync(join(bundled, 'kaanch.jpg'), jpg)
  writeFileSync(join(picked, 'kaanch.png'), Buffer.from('.PNG picked', 'latin1'))
  const pictures = readLookPictures(picked, bundled)
  expect(pictures.graphite).toMatch(/^data:image\/jpeg;base64,/)
  expect(pictures.kaanch).toMatch(/^data:image\/png;base64,/)
  expect(readLookPictures(join(folder, 'missing'), join(folder, 'also-missing'))).toEqual({})
})
