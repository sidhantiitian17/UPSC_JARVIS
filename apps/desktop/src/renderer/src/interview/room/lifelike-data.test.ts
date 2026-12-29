import { expect, it } from 'vitest'
import { HEADS, PLATE } from './lifelike-data'
import { ROOM } from './lifelike-head'
import { MEMBERS } from './members'

it('has a picture inside the app for every member and the room, and none on the web', () => {
  expect(Object.keys(HEADS).sort()).toEqual(MEMBERS.map((m) => m.id).sort())
  const pictures = [PLATE, ...Object.values(HEADS).flatMap((h) => [h.head, h.shapes])]
  for (const picture of pictures) expect(picture).toMatch(/^data:image\/webp;base64,/)
  // The room must open quickly on a small PC.
  expect(pictures.reduce((sum, p) => sum + p.length, 0)).toBeLessThan(2_000_000)
})

it.each(Object.entries(HEADS))('has a whole face for %s', (_, { shape }) => {
  const points = shape.p.length / 3
  expect(shape.uv).toHaveLength(points * 2)
  for (const share of [shape.w, shape.m, shape.e, shape.iris, shape.soft]) {
    expect(share).toHaveLength(points)
    expect(Math.min(...share)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...share)).toBeLessThanOrEqual(1)
  }
  for (const { d, uv } of Object.values(shape.shapes)) {
    expect(d).toHaveLength(points * 3)
    expect(uv).toHaveLength(points * 2)
    expect(Math.min(...uv)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...uv)).toBeLessThanOrEqual(1)
  }
  expect(shape.tri.length % 3).toBe(0)
  expect(Math.max(...shape.tri)).toBeLessThan(points)
  expect(shape.inner).toBeGreaterThan(0)
  expect(shape.relief.z).toHaveLength((shape.grid + 1) ** 2)
  expect(shape.relief.w).toHaveLength((shape.grid + 1) ** 2)
  expect(shape.box[0]).toBeGreaterThanOrEqual(0)
  expect(shape.box[0] + shape.box[2]).toBeLessThanOrEqual(ROOM.w)
})
