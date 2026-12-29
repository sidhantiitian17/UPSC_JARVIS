import { BODY, bodyArt, HEAD, headArt, overArt, ROOM, tableArt, wallArt } from './art'
import type { Member } from './members'
import { CLOSED, speech, type Mouth, type Speech } from './speech'

const FRAME_MS = 1000 / 30
type Picture = HTMLCanvasElement
type Actor = {
  m: Member
  body: Picture
  head: Picture
  over: Picture
  mouth: Mouth
  /** Where the head and the eyes point, and how far the brows are up. All of them glide. */
  turn: number
  look: number
  lookY: number
  nod: number
  brow: number
  blinkAt: number
  nodAt: number
  phase: number
}
export type Stage = {
  /** This member asks, or began to ask `ago` seconds before. The lips stop by themselves when the words should be over. */
  say: (id: string, text: string, options?: { seconds?: number; ago?: number }) => void
  /** Nobody asks: the panel listens to the candidate. */
  listen: () => void
  /** Who is moving their lips now, or null. */
  speaking: () => string | null
  /** The member drawn at this point of the page, for a press. */
  at: (clientX: number, clientY: number) => string | null
  resize: () => void
  destroy: () => void
}

/** SVG to a picture of a fixed size, so that its soft shading is worked out only once. */
async function picture(svg: string, width: number, height: number): Promise<Picture> {
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(image, 0, 0, width, height)
  return canvas
}

const glide = (from: number, to: number, speed: number, dt: number): number =>
  from + (to - from) * (1 - Math.exp(-speed * dt))

export async function createStage(
  canvas: HTMLCanvasElement,
  members: Member[],
  calm = false // the owner asked for less motion: lips and blinking only
): Promise<Stage> {
  const ctx = canvas.getContext('2d', { alpha: false })!
  const D = 1.6 // picture pixels for one unit
  const [wall, table, ...parts] = await Promise.all([
    picture(wallArt(members), 1920, 1080),
    picture(tableArt(members), 1920, 1080),
    ...members.flatMap((m) => [
      picture(bodyArt(m), BODY.w * D, BODY.h * D),
      picture(headArt(m), HEAD.w * D, HEAD.h * D),
      picture(overArt(m), HEAD.w * D, HEAD.h * D)
    ])
  ])
  const actors: Actor[] = members.map((m, i) => ({
    m,
    body: parts[i * 3],
    head: parts[i * 3 + 1],
    over: parts[i * 3 + 2],
    mouth: { ...CLOSED },
    turn: 0,
    look: 0,
    lookY: 0,
    nod: 0,
    brow: 0,
    blinkAt: 0.6 + i * 0.7,
    nodAt: 4 + i * 2.3,
    phase: i * 1.7
  }))
  // The middle person sits a little forward, so the others are drawn first.
  const order = [...actors].sort(
    (a, b) => Math.abs(b.m.x - ROOM.w / 2) - Math.abs(a.m.x - ROOM.w / 2)
  )

  let said: { id: string; speech: Speech; from: number } | null = null
  let last = 0
  let frame = 0
  const light = { x: ROOM.w / 2, on: 0 }
  const camera = { x: ROOM.w / 2, y: 560, zoom: 1 }
  let first = true
  // A PC without a graphics driver draws all this itself. When it falls behind, it gets fewer pixels.
  let detail = 1
  let slow = 0
  let count = 0

  const speakingNow = (now: number): string | null =>
    said && now - said.from < said.speech.seconds ? said.id : null

  function resize(): void {
    const before = canvas.width
    const shape = canvas.width / canvas.height
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5) * detail
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio))
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio))
    camera.zoom *= canvas.width / before
    if (Math.abs(canvas.width / canvas.height - shape) > 0.02) first = true
  }

  function eyes(a: Actor, closed: number): void {
    const { skin, face, age } = a.m
    for (const s of [-1, 1]) {
      const cx = s * 38
      const inner = cx - s * 19
      const outer = cx + s * 20
      const top = -13 + age * 2
      const lid = (y: number): void => {
        ctx.moveTo(inner, 2)
        ctx.bezierCurveTo(cx - s * 11, y, cx + s * 9, y - 1, outer, -3)
      }
      const upper = top + (9 - top) * closed
      ctx.save()
      ctx.beginPath()
      lid(upper)
      ctx.bezierCurveTo(cx + s * 11, 9, cx - s * 9, 11, inner, 2)
      ctx.closePath()
      ctx.fillStyle = '#ece5dd'
      ctx.fill()
      ctx.clip()
      const ix = cx + a.look * 6.5
      const iy = -1.5 + a.lookY * 3
      ctx.fillStyle = '#2b1710'
      ctx.beginPath()
      ctx.arc(ix, iy, 9, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#5a3523'
      ctx.beginPath()
      ctx.arc(ix, iy + 1.2, 7, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#0c0706'
      ctx.beginPath()
      ctx.arc(ix, iy, 3.9, 0, 7)
      ctx.fill()
      ctx.fillStyle = 'rgba(255,255,255,.9)'
      ctx.beginPath()
      ctx.arc(ix - 2.6, iy - 3, 1.9, 0, 7)
      ctx.fill()
      // the lid's shadow on the eye
      ctx.fillStyle = 'rgba(40,15,8,.34)'
      ctx.beginPath()
      lid(upper)
      ctx.lineTo(outer, -20)
      ctx.lineTo(inner, -20)
      ctx.closePath()
      ctx.translate(0, 4)
      ctx.fill()
      ctx.restore()
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#1a0d08'
      ctx.lineWidth = 3
      ctx.beginPath()
      lid(upper)
      ctx.stroke()
      ctx.strokeStyle = skin[2]
      ctx.globalAlpha = 0.55
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(inner + s * 2, -3)
      ctx.bezierCurveTo(
        cx - s * 11,
        top - 6 + closed * 6,
        cx + s * 11,
        top - 7 + closed * 6,
        outer + s,
        -8
      )
      ctx.moveTo(inner, 3)
      ctx.bezierCurveTo(cx - s * 9, 12, cx + s * 11, 10, outer, -2)
      ctx.stroke()
      ctx.globalAlpha = 1
      brow(a, s, face[0])
    }
  }

  function brow(a: Actor, s: number, w: number): void {
    const y = -31 - a.brow * 5
    const t = 4.6 * a.m.brow
    ctx.fillStyle = a.m.style === 'turban' ? '#1c1a1c' : a.m.hair
    ctx.globalAlpha = 0.86
    ctx.beginPath()
    ctx.moveTo(s * 15, y)
    ctx.bezierCurveTo(s * 27, y - 6, s * 46, y - 8, s * Math.min(67, w - 12), y + 5)
    ctx.bezierCurveTo(s * 48, y - 8 + t * 1.2, s * 30, y - 4 + t * 1.6, s * 16, y + t * 1.6)
    ctx.closePath()
    ctx.fill()
    ctx.globalAlpha = 1
  }

  function mouthOf(a: Actor): void {
    const { open, wide, teeth } = a.mouth
    const woman = a.m.style === 'bun' || a.m.style === 'bob'
    const half = (woman ? 25 : 28) * (1 + (wide > 0 ? wide * 0.12 : wide * 0.27))
    const y = 85
    const up = open * 4.5
    const down = open * 21
    const lipTop = (woman ? 7.6 : 5.6) + (wide < 0 ? -wide * 1.4 : 0)
    const lipLow = (woman ? 10 : 8.2) + (wide < 0 ? -wide * 1.6 : 0)
    const inner = half * 0.86
    const corner = y - 1.8
    if (open > 0.02) {
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(-inner, corner)
      ctx.bezierCurveTo(-inner * 0.5, y - up * 1.3, inner * 0.5, y - up * 1.3, inner, corner)
      ctx.bezierCurveTo(
        inner * 0.62,
        y + down * 1.32,
        -inner * 0.62,
        y + down * 1.32,
        -inner,
        corner
      )
      ctx.closePath()
      ctx.fillStyle = '#2a0c0b'
      ctx.fill()
      ctx.clip()
      ctx.fillStyle = '#a24a48'
      ctx.beginPath()
      ctx.ellipse(0, y + down + 5, inner * 0.6, 4 + down * 0.42, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = `rgba(240,232,219,${0.55 + teeth * 0.4})`
      ctx.beginPath()
      ctx.ellipse(0, y - up - 1, inner * 0.8, 2.5 + teeth * 5, 0, 0, 7)
      ctx.fill()
      ctx.restore()
    }
    // upper lip with its bow, then the fuller lower lip
    ctx.fillStyle = a.m.lips
    ctx.beginPath()
    ctx.moveTo(-half, corner)
    ctx.bezierCurveTo(
      -half * 0.6,
      y - lipTop * 0.8 - up,
      -half * 0.3,
      y - lipTop - up,
      0,
      y - lipTop * 0.72 - up
    )
    ctx.bezierCurveTo(half * 0.3, y - lipTop - up, half * 0.6, y - lipTop * 0.8 - up, half, corner)
    ctx.bezierCurveTo(
      inner * 0.5,
      y - up * 1.3 + 0.8,
      -inner * 0.5,
      y - up * 1.3 + 0.8,
      -half,
      corner
    )
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = 'rgba(30,5,5,.2)'
    ctx.fill()
    ctx.fillStyle = a.m.lips
    ctx.beginPath()
    ctx.moveTo(-half, corner)
    ctx.bezierCurveTo(-inner * 0.62, y + down * 1.32, inner * 0.62, y + down * 1.32, half, corner)
    ctx.bezierCurveTo(
      half * 0.6,
      y + down * 1.2 + lipLow * 1.25,
      -half * 0.6,
      y + down * 1.2 + lipLow * 1.25,
      -half,
      corner
    )
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,235,225,.28)'
    ctx.lineWidth = 2.4
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(-half * 0.34, y + down + lipLow * 0.52)
    ctx.quadraticCurveTo(-1, y + down + lipLow * 0.72, half * 0.26, y + down + lipLow * 0.52)
    ctx.stroke()
    if (open < 0.12) {
      ctx.strokeStyle = 'rgba(45,12,10,.75)'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(-half * 0.98, corner)
      ctx.quadraticCurveTo(0, y + 3.4 - a.brow, half * 0.98, corner)
      ctx.stroke()
    }
  }

  function draw(a: Actor, now: number): void {
    const { m } = a
    const breath = calm ? 0 : Math.sin(now * 1.5 + a.phase)
    ctx.save()
    ctx.translate(m.x, m.y)
    ctx.scale(m.size, m.size)
    ctx.save()
    ctx.translate(0, 150)
    ctx.scale(1 + breath * 0.0022, 1 + breath * 0.004)
    ctx.translate(0, -150)
    ctx.drawImage(a.body, -BODY.x, -BODY.y, BODY.w, BODY.h)
    ctx.restore()

    // The head turns on the neck, and the features slide a little further than the skull.
    ctx.translate(0, 128)
    ctx.scale(0.93, 0.93)
    ctx.rotate(a.turn * 0.035 + (calm ? 0 : Math.sin(now * 0.55 + a.phase) * 0.006))
    ctx.translate(a.turn * 5, -128 + breath * 0.8 + a.nod * 6)
    const jaw = a.mouth.open * 0.055
    const cut = HEAD.y + 64 // just above the lips
    const unit = a.head.width / HEAD.w
    // The lower face goes first and reaches under the upper one, so no seam shows between them.
    const under = 6
    ctx.drawImage(
      a.head,
      0,
      (cut - under) * unit,
      a.head.width,
      a.head.height - (cut - under) * unit,
      -HEAD.x,
      -HEAD.y + cut - under,
      HEAD.w,
      (HEAD.h - cut + under) * (1 + jaw)
    )
    ctx.drawImage(a.head, 0, 0, a.head.width, cut * unit, -HEAD.x, -HEAD.y, HEAD.w, cut)
    ctx.translate(a.turn * 2.4, a.nod * 1.5)
    const until = a.blinkAt - now
    const closed = until < 0 && until > -0.2 ? Math.sin((-until / 0.2) * Math.PI) : 0
    if (until < -0.2) a.blinkAt = now + 1.8 + Math.random() * 3.6
    eyes(a, closed)
    mouthOf(a)
    ctx.drawImage(a.over, -HEAD.x, -HEAD.y, HEAD.w, HEAD.h)
    ctx.restore()
  }

  function tick(time: number): void {
    frame = requestAnimationFrame(tick)
    const now = time / 1000
    if (time - last < FRAME_MS - 2) return
    const dt = Math.min(0.1, (time - last) / 1000)
    if (time - last < 500) {
      slow += time - last > 48 ? 1 : 0
      if (++count === 30) {
        if (slow > 15 && detail > 0.5) {
          detail *= 0.8
          resize()
        }
        slow = count = 0
      }
    }
    last = time
    const id = speakingNow(now)
    if (said && !id) said = null
    const speaker = actors.find((a) => a.m.id === id)

    for (const a of actors) {
      const target = a === speaker && said ? said.speech.at(now - said.from) : CLOSED
      const quick = a === speaker ? 34 : 16
      a.mouth.open = glide(a.mouth.open, target.open, quick, dt)
      a.mouth.wide = glide(a.mouth.wide, target.wide, quick * 0.6, dt)
      a.mouth.teeth = glide(a.mouth.teeth, target.teeth, quick, dt)
      // The one who asks looks at the candidate; the others look at the one who asks.
      const middle = (ROOM.w / 2 - a.m.x) / ROOM.w
      let look = middle * 0.5
      if (speaker && a !== speaker) look = Math.sign(speaker.m.x - a.m.x) * 0.95
      if (!calm) look += Math.sin(now * 0.37 + a.phase * 2) * 0.12
      a.look = glide(a.look, Math.max(-1, Math.min(1, look)), 7, dt)
      a.lookY = glide(a.lookY, a === speaker ? 0.1 : 0.25, 4, dt)
      const turn = speaker && a !== speaker ? Math.sign(speaker.m.x - a.m.x) * 0.8 : middle * 0.7
      a.turn = calm ? 0 : glide(a.turn, turn, 2.6, dt)
      const lively = a === speaker ? a.mouth.open * 0.35 + Math.sin(now * 2.3) * 0.25 : 0
      a.brow = glide(a.brow, a === speaker ? 0.35 + lively : 0, 5, dt)
      // A listener nods now and then; the speaker's head moves with the words.
      const sinceNod = now - a.nodAt
      if (sinceNod > 1.1) a.nodAt = now + 5 + Math.random() * 7
      const nod = sinceNod > 0 && sinceNod < 1.1 ? Math.sin(sinceNod * 5.7) * 0.6 : 0
      a.nod = calm ? 0 : glide(a.nod, a === speaker ? lively * 0.8 : nod, 8, dt)
    }

    // On a wide screen the whole board stays in view; on a narrow one the camera goes to the speaker.
    const { width, height } = canvas
    const aspect = width / height
    const wide = aspect > 1.25
    const seen = wide
      ? ROOM.w / (speaker && !calm ? 1.07 : 1.0)
      : Math.max(560, 1080 * aspect * 0.98)
    const zoom = Math.max(width / seen, height / ROOM.h)
    const x = speaker
      ? wide
        ? ROOM.w / 2 + (speaker.m.x - ROOM.w / 2) * 0.16
        : speaker.m.x
      : ROOM.w / 2
    const speed = first ? 1e6 : calm ? 1e6 : 2.2
    first = false
    camera.zoom = glide(camera.zoom, zoom, speed, dt || 1)
    camera.x = glide(camera.x, x, speed, dt || 1)
    camera.y = glide(camera.y, wide ? 545 : 600, speed, dt || 1)
    const halfW = width / camera.zoom / 2
    const halfH = height / camera.zoom / 2
    const cx = Math.min(ROOM.w - halfW, Math.max(halfW, camera.x))
    const cy = Math.min(ROOM.h - halfH, Math.max(halfH, camera.y))
    ctx.setTransform(
      camera.zoom,
      0,
      0,
      camera.zoom,
      width / 2 - cx * camera.zoom,
      height / 2 - cy * camera.zoom
    )
    ctx.imageSmoothingQuality = 'medium'
    // The wall moves less than the people and the table more, which gives the room its depth.
    const drift = calm ? 0 : cx - ROOM.w / 2 + Math.sin(now * 0.13) * 14
    ctx.drawImage(wall, -40 + drift * 0.12, -20, ROOM.w + 80, ROOM.h + 45)
    for (const a of order) draw(a, now)
    // A soft light stays on the one who asks.
    light.on = glide(light.on, speaker ? 1 : 0, calm ? 1e6 : 3, dt)
    if (speaker)
      light.x = light.on < 0.05 || calm ? speaker.m.x : glide(light.x, speaker.m.x, 5, dt)
    if (light.on > 0.02) {
      const spot = ctx.createRadialGradient(light.x, 520, 130, light.x, 560, 640)
      spot.addColorStop(0, 'rgba(18,7,2,0)')
      spot.addColorStop(1, `rgba(18,7,2,${0.46 * light.on})`)
      ctx.fillStyle = spot
      ctx.fillRect(0, 0, ROOM.w, ROOM.h)
    }
    ctx.drawImage(table, -30 - drift * 0.05, -4, ROOM.w + 60, ROOM.h + 34)
  }

  resize()
  frame = requestAnimationFrame(tick)
  return {
    say(id, text, { seconds, ago = 0 } = {}) {
      const words = speech(text, seconds)
      const known = members.some((m) => m.id === id)
      said =
        known && ago < words.seconds
          ? { id, speech: words, from: performance.now() / 1000 - ago }
          : null
    },
    listen() {
      said = null
    },
    speaking: () => speakingNow(performance.now() / 1000),
    at(clientX, clientY) {
      const box = canvas.getBoundingClientRect()
      const at = ctx.getTransform().inverse()
      const px = ((clientX - box.left) / box.width) * canvas.width
      const py = ((clientY - box.top) / box.height) * canvas.height
      const { x, y } = at.transformPoint({ x: px, y: py })
      const hit = members.find((m) => Math.abs(x - m.x) < 140 && y > m.y - 170)
      return hit?.id ?? null
    },
    resize,
    destroy: () => cancelAnimationFrame(frame)
  }
}
