import {
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  TextureLoader,
  Vector3,
  WebGLRenderer
} from 'three'
import { Acting } from './acts'
import { ActPlayer } from './lifelike-act'
import { CLIPS, HEADS, PLATE } from './lifelike-data'
import { LifelikeHead, ROOM } from './lifelike-head'
import type { Member } from './members'
import { mouthMix } from './mouth'
import { CLOSED, speech, type Mouth, type Speech } from './speech'
import type { Stage } from './stage'

const FRAME_MS = 1000 / 30
const REST_S = 0.7 // a head comes to rest before its clip
const DISTANCE = 3400 // the calm perspective of a portrait lens
type Person = {
  id: string
  head: LifelikeHead
  /** The middle between the eyes, in the scene. */
  x: number
  mouth: Mouth
  look: number
  dart: number
  dartAt: number
  blinkAt: number
  nodAt: number
  nod: number
  phase: number
}
const glide = (from: number, to: number, speed: number, dt: number): number =>
  from + (to - from) * (1 - Math.exp(-speed * dt))
const between = (low: number, value: number, high: number): number =>
  Math.max(low, Math.min(high, value))

/**
 * The same stage as the drawn one, with photo-like people in 3D. It fails where the PC has no 3D, and
 * `onLost` tells when the graphics driver takes the picture away later.
 */
export async function createLifelikeStage(
  canvas: HTMLCanvasElement,
  members: Member[],
  calm = false,
  onLost: () => void = () => undefined
): Promise<Stage> {
  const context = canvas.getContext('webgl2', { alpha: false, powerPreference: 'low-power' })
  if (!context) throw new Error('This PC has no 3D.')
  const renderer = new WebGLRenderer({ canvas, context })
  // The pictures are shown as they are, so nothing may convert their colors.
  renderer.outputColorSpace = LinearSRGBColorSpace
  const loader = new TextureLoader()
  const scene = new Scene()
  const camera = new PerspectiveCamera(18, 1, 10, 9000)
  const [plate, ...pictures] = await Promise.all([
    loader.loadAsync(PLATE),
    ...members.flatMap(({ id }) => [
      loader.loadAsync(HEADS[id].head),
      loader.loadAsync(HEADS[id].shapes)
    ])
  ])
  plate.generateMipmaps = false
  plate.minFilter = LinearFilter
  for (const picture of pictures) {
    picture.minFilter = LinearMipmapLinearFilter
    picture.anisotropy = 4
  }
  const wall = new Mesh(
    new PlaneGeometry(ROOM.w, ROOM.h),
    new MeshBasicMaterial({ map: plate, depthTest: false, depthWrite: false })
  )
  wall.renderOrder = -1
  scene.add(wall)
  const people: Person[] = members.map(({ id }, i) => {
    const head = new LifelikeHead(HEADS[id].shape, pictures[i * 2], pictures[i * 2 + 1])
    scene.add(head.group)
    return {
      id,
      head,
      x: head.shape.eyes[0] - ROOM.w / 2,
      mouth: { ...CLOSED },
      look: 0,
      dart: 0,
      dartAt: 0,
      blinkAt: 0.8 + i * 0.9,
      nodAt: 4 + i * 2.3,
      nod: 0,
      phase: i * 1.7
    }
  })

  // Notes and other small acts. With less motion asked for there are none.
  const players = calm ? [] : CLIPS.map((clip) => new ActPlayer(clip, scene))
  const acting = new Acting(CLIPS)
  let doing: { player: ActPlayer; from: number; begun: boolean } | null = null

  let said: { id: string; speech: Speech; from: number } | null = null
  const view = { x: 0, y: 0, half: ROOM.h / 2 }
  let first = true
  let last = 0
  let frame = 0
  // A PC without a graphics card draws all this itself. When it falls behind, it gets fewer pixels.
  let detail = 1
  let slow = 0
  let count = 0
  const speakingNow = (now: number): string | null =>
    said && now - said.from < said.speech.seconds ? said.id : null

  function size(): void {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * detail)
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
  }
  function resize(): void {
    size()
    first = true
  }

  /** One member at a time does something small. The head first comes to rest, as it is when the clip begins. */
  function act(speaker: Person | undefined, now: number, dt: number): void {
    if (!doing) {
      if (!players.length) return
      const next = acting.pick(now, speaker?.id ?? null, inView)
      const player = players.find(({ clip }) => clip === next)
      if (player) doing = { player, from: now, begun: false }
      return
    }
    const { player } = doing
    const asks = player.clip.member === speaker?.id
    if (!doing.begun && !asks) {
      if (now - doing.from < REST_S) return
      doing.begun = true
      player.start()
    }
    if (asks) player.leave()
    if (player.step(dt)) return
    doing = null
    acting.rest(now)
  }

  /** While nobody asks, a narrow screen turns to whoever does something, so everyone counts as in view. */
  function inView(member: string): boolean {
    if (camera.aspect <= 1.2 && !speakingNow(performance.now() / 1000)) return true
    const x = people.find(({ id }) => id === member)?.x ?? Infinity
    return Math.abs(x - view.x) < view.half * camera.aspect
  }

  function move(a: Person, speaker: Person | undefined, now: number, dt: number): void {
    const { head } = a
    const asks = a === speaker
    const rests = doing?.player.clip.member === a.id
    const target = asks && said ? said.speech.at(now - said.from) : CLOSED
    const quick = asks ? 26 : 14
    a.mouth.open = glide(a.mouth.open, target.open, quick, dt)
    a.mouth.wide = glide(a.mouth.wide, target.wide, quick * 0.7, dt)
    const until = a.blinkAt - now
    if (until < -0.24) a.blinkAt = now + 2 + Math.random() * 4
    const closed =
      until < 0 ? Math.min(1, Math.sin((Math.min(-until, 0.24) / 0.24) * Math.PI) * 1.25) : 0
    const { aa, ee, oo } = mouthMix(a.mouth)
    head.mouth.set(aa, ee, oo, closed)

    // The one who asks looks at the candidate; the others look at the one who asks.
    const away = speaker && !asks ? speaker.x - a.x : 0
    const look = away ? Math.sign(away) * Math.min(1, 0.55 + Math.abs(away) / 1600) : 0
    if (now > a.dartAt) {
      a.dart = calm ? 0 : (Math.random() - 0.5) * 0.22
      a.dartAt = now + 0.7 + Math.random() * 2.2
    }
    a.look = glide(a.look, rests ? 0 : look + a.dart, 16, dt)
    head.gaze.set(a.look * head.shape.face * 0.028, 0)
    if (calm) return
    if (rests) {
      a.nod = glide(a.nod, 0, 8, dt)
      head.turn.multiplyScalar(Math.exp(-8 * dt))
      head.lift.multiplyScalar(Math.exp(-8 * dt))
      return
    }

    // A listener nods now and then; the speaker's head moves with the words.
    const past = now - a.nodAt
    if (past > 1.2) a.nodAt = now + 5 + Math.random() * 8
    const nod = past > 0 && past < 1.2 ? Math.sin(past * 5.2) * 0.045 : 0
    const talk =
      a.mouth.open * 0.035 + Math.sin(now * 2.1 + a.phase) * 0.018 + Math.sin(now * 3.7) * 0.01
    a.nod = glide(a.nod, asks ? talk : nod, 7, dt)
    const turn = asks ? Math.sin(now * 0.9 + a.phase) * 0.045 : look * 0.2
    head.turn.set(
      a.nod + Math.sin(now * 0.43 + a.phase) * 0.008,
      glide(head.turn.y, turn + Math.sin(now * 0.31 + a.phase * 2) * 0.012, 3.2, dt),
      Math.sin(now * 0.37 + a.phase) * 0.008 + (asks ? Math.sin(now * 1.3) * 0.014 : 0)
    )
    head.lift.y = Math.sin(now * 1.35 + a.phase) * 0.7
  }

  function aim(speaker: Person | undefined, now: number, dt: number): void {
    // On a wide screen the whole board stays in view; on a narrow one the camera goes to the speaker.
    const wide = camera.aspect > 1.2
    const whole = Math.min(ROOM.h / 2, ROOM.w / 2 / camera.aspect)
    const close = speaker && !calm
    const shown = speaker ?? people.find(({ id }) => id === doing?.player.clip.member)
    // Someone who writes is shown with their hands.
    let half = speaker ? 330 : shown ? 400 : 420
    if (wide) half = close ? whole * 0.955 : whole
    const side = Math.max(0, ROOM.w / 2 - half * camera.aspect)
    const x = between(-side, wide ? (close ? speaker.x * 0.08 : 0) : (shown?.x ?? 0), side)
    const rise = Math.max(0, ROOM.h / 2 - half)
    const y = between(-rise, wide ? -10 : shown && !speaker ? -140 : -60, rise)
    const speed = first || calm ? 1e6 : 1.9
    first = false
    view.x = glide(view.x, x, speed, dt || 1)
    view.y = glide(view.y, y, speed, dt || 1)
    view.half = glide(view.half, half, speed, dt || 1)
    camera.fov = (2 * Math.atan(view.half / DISTANCE) * 180) / Math.PI
    camera.position.set(view.x + (calm ? 0 : Math.sin(now * 0.23) * 26), view.y, DISTANCE)
    camera.lookAt(view.x, view.y, 0)
    camera.updateProjectionMatrix()
  }

  function tick(time: number): void {
    frame = requestAnimationFrame(tick)
    if (time - last < FRAME_MS - 2) return
    const now = time / 1000
    const dt = Math.min(0.1, (time - last) / 1000)
    if (time - last < 500) {
      slow += time - last > 50 ? 1 : 0
      if (++count === 30) {
        if (slow > 15 && detail > 0.5) {
          detail *= 0.8
          size()
        }
        slow = count = 0
      }
    }
    last = time
    const id = speakingNow(now)
    if (said && !id) said = null
    const speaker = people.find((a) => a.id === id)
    act(speaker, now, dt)
    for (const a of people) move(a, speaker, now, dt)
    aim(speaker, now, dt)
    renderer.render(scene, camera)
  }

  canvas.addEventListener('webglcontextlost', onLost)
  resize()
  frame = requestAnimationFrame(tick)
  return {
    say(id, text, { seconds, ago = 0 } = {}) {
      said = { id, speech: speech(text, seconds), from: performance.now() / 1000 - ago }
    },
    listen() {
      said = null
    },
    speaking: () => speakingNow(performance.now() / 1000),
    at(clientX, clientY) {
      const box = canvas.getBoundingClientRect()
      const to = new Vector3(
        ((clientX - box.left) / box.width) * 2 - 1,
        1 - ((clientY - box.top) / box.height) * 2,
        0.5
      )
        .unproject(camera)
        .sub(camera.position)
      const x = camera.position.x - (to.x / to.z) * camera.position.z
      return people.find((a) => Math.abs(a.x - x) < 170)?.id ?? null
    },
    resize,
    destroy() {
      cancelAnimationFrame(frame)
      canvas.removeEventListener('webglcontextlost', onLost)
      for (const player of players) player.dispose()
      for (const { head } of people) head.dispose()
      wall.geometry.dispose()
      wall.material.dispose()
      plate.dispose()
      renderer.dispose()
    }
  }
}
