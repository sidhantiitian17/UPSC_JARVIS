import { Scene, type Mesh, type ShaderMaterial } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActPlayer, type Clip } from './lifelike-act'
import { CLIPS, HEADS } from './lifelike-data'
import { ROOM } from './lifelike-head'

const CLIP: Clip = {
  name: 'note',
  member: 'm2',
  writes: true,
  box: [400, 340, 390, 585],
  video: 'data:video/webm;base64,AAAA'
}
const DT = 1 / 30

function player(play: () => Promise<void> = async () => undefined): {
  act: ActPlayer
  scene: Scene
  shown: () => number
  film: { ready: number; at: number }
} {
  const film = { ready: 0, at: 0 }
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => film.ready)
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(5)
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => film.at)
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation((at) => {
    film.at = at
  })
  const scene = new Scene()
  const act = new ActPlayer(CLIP, scene)
  const mesh = scene.children[0] as Mesh<never, ShaderMaterial>
  return {
    act,
    scene,
    film,
    shown: () => (mesh.visible ? (mesh.material.uniforms.shown.value as number) : 0)
  }
}
/** Runs until the act is over, and says after how many seconds. */
function run(act: ActPlayer, film: { at: number }, plays: boolean): number {
  let seconds = 0
  while (act.step(DT) && seconds < 60) {
    seconds += DT
    if (plays) film.at += DT
  }
  return seconds
}

describe('a clip over its member', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('fades in, plays once and is gone at the end', () => {
    const { act, film, shown } = player()
    act.start()
    act.step(DT)
    expect(shown()).toBe(0) // no picture of the clip yet
    film.ready = 4
    film.at = 0.1
    for (let i = 0; i < 20; i++) act.step(DT)
    expect(shown()).toBe(1)
    expect(run(act, film, true)).toBeCloseTo(4.9, 0)
    expect(shown()).toBe(0)
  })

  it('makes way quickly when its member begins to ask', () => {
    const { act, film, shown } = player()
    act.start()
    film.ready = 4
    film.at = 1
    for (let i = 0; i < 20; i++) act.step(DT)
    act.leave()
    expect(run(act, film, true)).toBeLessThan(0.5)
    expect(shown()).toBe(0)
  })

  it('gives up when the clip never comes', () => {
    const { act, film } = player()
    act.start()
    expect(run(act, film, false)).toBeLessThan(4)
  })

  it('gives up when the browser refuses to play it', async () => {
    const { act } = player(() => Promise.reject(new Error('no')))
    act.start()
    await new Promise((done) => setTimeout(done))
    expect(act.step(DT)).toBe(false)
  })

  it('leaves nothing behind', () => {
    const { act, scene } = player()
    act.dispose()
    expect(scene.children).toHaveLength(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x')
  })

  it('exists for members of the room, inside the room', () => {
    expect(CLIPS.some(({ writes }) => writes)).toBe(true)
    for (const { member, box } of CLIPS) {
      const [x, y, w, h] = box
      expect(HEADS[member]).toBeDefined()
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0)
      expect([x + w <= ROOM.w, y + h <= ROOM.h]).toEqual([true, true])
    }
  })
})
