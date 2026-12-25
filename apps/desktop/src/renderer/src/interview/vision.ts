type Point = { x: number; y: number }
export type Sample = {
  gazeX: number
  gazeY: number
  tilt: number
  lean: number
  yaw: number
  pitch: number
  roll: number
  hands: (Point | null)[]
}
export type Estimate = {
  contact: number
  upright: number
  fidget: number | null
  yaw: number
  pitch: number
  roll: number
}

export function createMeter(): (sample: Sample) => Estimate | null {
  const neutral = { gazeX: 0, gazeY: 0, tilt: 0, lean: 0, yaw: 0, pitch: 0, roll: 0 }
  let calibration = 0,
    frames = 0,
    contact = 0,
    upright = 0,
    motion = 0,
    visible = 0
  let previous: Sample['hands'] = []
  return (sample) => {
    if (calibration < 5) {
      for (const key of Object.keys(neutral) as (keyof typeof neutral)[]) {
        neutral[key] += sample[key] / 5
      }
      calibration++
      previous = sample.hands
      return null
    }
    frames++
    const yaw = Math.round(sample.yaw - neutral.yaw)
    const pitch = Math.round(sample.pitch - neutral.pitch)
    const roll = Math.round(sample.roll - neutral.roll)
    // Heuristics relative to the user's lens gaze and shoulder width, not clinical scores.
    if (
      Math.abs(yaw) < 15 &&
      Math.abs(pitch) < 15 &&
      Math.hypot(sample.gazeX - neutral.gazeX, sample.gazeY - neutral.gazeY) < 0.12
    )
      contact++
    if (Math.abs(sample.tilt - neutral.tilt) < 8 && Math.abs(sample.lean - neutral.lean) < 0.16)
      upright++
    const distances = sample.hands.flatMap((hand, i) => {
      const last = previous[i]
      return hand && last ? [Math.hypot(hand.x - last.x, hand.y - last.y)] : []
    })
    previous = sample.hands
    if (distances.length) {
      visible++
      if (Math.max(...distances) > 0.1) motion++
    }
    return {
      contact: Math.round((100 * contact) / frames),
      upright: Math.round((100 * upright) / frames),
      fidget: distances.length ? Math.round((100 * motion) / visible) : null,
      yaw,
      pitch,
      roll
    }
  }
}
