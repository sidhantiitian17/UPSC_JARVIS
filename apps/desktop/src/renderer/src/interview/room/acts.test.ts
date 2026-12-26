import { describe, expect, it } from 'vitest'
import { Acting, type Act } from './acts'

const ACTS: Act[] = [
  { name: 'note', member: 'm2', writes: true },
  { name: 'page', member: 'chair', writes: true },
  { name: 'glasses', member: 'w1', writes: false },
  { name: 'cuff', member: 'm3', writes: false }
]
const all = (): boolean => true

/** Runs the panel for some minutes: each act lasts four seconds. */
function run(
  speaker: (now: number) => string | null,
  inView: (member: string) => boolean = all,
  seconds = 1200
): { at: number; act: Act; speaker: string | null }[] {
  let seed = 7
  const acting = new Acting(ACTS, () => (seed = (seed * 16807) % 2147483647) / 2147483647)
  const seen: { at: number; act: Act; speaker: string | null }[] = []
  for (let now = 0; now < seconds; now += 0.1) {
    const act = acting.pick(now, speaker(now), inView)
    if (!act) continue
    seen.push({ at: now, act, speaker: speaker(now) })
    now += 4
    acting.rest(now)
  }
  return seen
}

describe('small acts', () => {
  it('come now and then, at uneven moments', () => {
    const seen = run(() => null)
    const gaps = seen.slice(1).map(({ at }, i) => at - seen[i].at - 4)
    expect(seen[0].at).toBeGreaterThan(4)
    expect(Math.min(...gaps)).toBeGreaterThan(6.5)
    expect(Math.max(...gaps)).toBeLessThan(22)
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(5)
  })

  it('are never done by the member who asks, and by nobody twice in a row', () => {
    const seen = run((now) => ACTS[Math.floor(now / 9) % 4].member)
    expect(seen.length).toBeGreaterThan(20)
    for (const { act, speaker } of seen) expect(act.member).not.toBe(speaker)
    seen.slice(1).forEach(({ act }, i) => expect(act.member).not.toBe(seen[i].act.member))
  })

  it('are mostly notes while the candidate answers', () => {
    const notes = run(() => null).filter(({ act }) => act.writes).length
    const other = run(() => 'w2').filter(({ act }) => act.writes).length
    expect(notes).toBeGreaterThan(other)
  })

  it('come soon after a while in which nobody could', () => {
    let free = false
    const acting = new Acting(ACTS, () => 0.9)
    for (let now = 0; now < 30; now += 0.1) expect(acting.pick(now, null, () => free)).toBeNull()
    free = true
    expect(acting.pick(31.1, null, () => free)).not.toBeNull()
  })

  it('leave out members the camera does not show', () => {
    expect(
      run(
        () => null,
        (member) => member === 'w2'
      )
    ).toEqual([])
    const seen = run(
      () => null,
      (member) => member !== 'm3'
    )
    expect(seen.some(({ act }) => act.member === 'm3')).toBe(false)
  })
})
