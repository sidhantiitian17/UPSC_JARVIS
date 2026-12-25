import { expect, it } from 'vitest'
import { createMeter } from './vision'

it('calibrates, then separates gaze, shoulder tilt, head rotation and hand movement', () => {
  const sample = {
    gazeX: 0,
    gazeY: 0,
    tilt: 4,
    lean: 0,
    yaw: 10,
    pitch: 2,
    roll: 0,
    hands: [{ x: 0, y: 0 }]
  }
  const measure = createMeter()
  for (let i = 0; i < 5; i++) expect(measure(sample)).toBeNull()
  expect(measure(sample)).toMatchObject({ contact: 100, upright: 100, fidget: 0, yaw: 0 })
  expect(measure({ ...sample, gazeX: 0.3, tilt: 20, hands: [{ x: 0.5, y: 0 }] })).toMatchObject({
    contact: 50,
    upright: 50,
    fidget: 50,
    yaw: 0
  })
  expect(measure({ ...sample, yaw: 32, hands: [] })).toMatchObject({
    contact: 33,
    upright: 67,
    fidget: null,
    yaw: 22
  })
  expect(measure(sample)?.fidget).toBeNull()
})
