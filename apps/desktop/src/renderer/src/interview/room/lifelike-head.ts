import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type Texture
} from 'three'
import type { HeadShape } from './lifelike-data'

/** The size of the room's picture. The middle of it is the middle of the 3D scene. */
export const ROOM = { w: 1920, h: 1088 }

/** Turns the head on the neck. What lies below the collar has no share in it and stays with the body. */
const TURN = `
uniform vec3 pivot; uniform vec3 turn; uniform vec3 lift;
vec4 placed(vec3 p, float share) {
  vec3 q = p - pivot;
  vec3 c = cos(turn * share);
  vec3 s = sin(turn * share);
  q = vec3(c.y * q.x + s.y * q.z, q.y, c.y * q.z - s.y * q.x);
  q = vec3(q.x, c.x * q.y - s.x * q.z, s.x * q.y + c.x * q.z);
  q = vec3(c.z * q.x - s.z * q.y, s.z * q.x + c.z * q.y, q.z);
  return projectionMatrix * modelViewMatrix * vec4(q + pivot + lift * share, 1.0);
}`

const HEAD_VERTEX = `
attribute float share; varying vec2 at; ${TURN}
void main() { at = uv; gl_Position = placed(position, share); }`
const HEAD_FRAGMENT = `
uniform sampler2D head; varying vec2 at;
void main() { gl_FragColor = texture2D(head, at); }`

// Each spoken shape is a photo of the same face. The points move towards it while its picture fades in.
const FACE_VERTEX = `
attribute float share;
attribute vec4 mask; // mouth, eyes, iris, soft edge
attribute vec3 moveA, moveE, moveO, moveC;
attribute vec4 atAE, atOC;
uniform vec4 mouth; uniform vec2 gaze;
varying vec2 at; varying vec4 ae, oc, show; varying float soft; ${TURN}
void main() {
  show = vec4(mouth.xyz * mask.x, mouth.w * mask.y);
  at = uv; ae = atAE; oc = atOC; soft = mask.w;
  vec3 p = position + moveA * show.x + moveE * show.y + moveO * show.z + moveC * show.w;
  p.xy += gaze * mask.z * (1.0 - mouth.w);
  gl_Position = placed(p, share);
}`
const faceFragment = (inside: boolean): string => `
uniform sampler2D head, shapes;
varying vec2 at; varying vec4 ae, oc, show; varying float soft;
void main() {
  vec4 skin = texture2D(head, at);
  vec3 color = skin.rgb;
  float open = show.x + show.y + show.z;
  ${inside ? 'if (open < 0.02) discard;' : ''}
  if (open > 0.004) {
    vec3 said = vec3(0.0);
    if (show.x > 0.002) said += texture2D(shapes, ae.xy).rgb * show.x;
    if (show.y > 0.002) said += texture2D(shapes, ae.zw).rgb * show.y;
    if (show.z > 0.002) said += texture2D(shapes, oc.xy).rgb * show.z;
    color = ${inside ? 'said / open' : 'color * max(0.0, 1.0 - open) + said'};
  }
  ${inside ? '' : 'if (show.w > 0.004) color = mix(color, texture2D(shapes, oc.zw).rgb, min(1.0, show.w));'}
  gl_FragColor = vec4(color, skin.a * soft);
}`

const attribute = (values: number[], size: number): BufferAttribute =>
  new BufferAttribute(new Float32Array(values), size)
/** Picture pixels, counted from the top left, to the scene, counted from the middle and upwards. */
const toScene = (p: number[]): number[] =>
  p.map((v, i) => [v - ROOM.w / 2, ROOM.h / 2 - v, v][i % 3])
const upwards = (d: number[]): number[] => d.map((v, i) => (i % 3 === 1 ? -v : v))
const fromBelow = (uv: number[]): number[] => uv.map((v, i) => (i % 2 ? 1 - v : v))
const pairs = (a: number[], b: number[]): number[] => {
  const [x, y] = [fromBelow(a), fromBelow(b)]
  return Array.from({ length: a.length / 2 }, (_, i) => [
    x[i * 2],
    x[i * 2 + 1],
    y[i * 2],
    y[i * 2 + 1]
  ]).flat()
}

/** One person's head: a relief of the whole head, and over it the face that talks, blinks and looks. */
export class LifelikeHead {
  readonly group = new Group()
  /** aa, ee, oo, and the eyes closed; each 0 to 1. */
  readonly mouth = new Vector4()
  readonly gaze = new Vector2()
  /** Nod, turn and tilt in radians. */
  readonly turn = new Vector3()
  readonly lift = new Vector3()
  private readonly parts: { dispose: () => void }[]

  constructor(
    readonly shape: HeadShape,
    head: Texture,
    shapes: Texture
  ) {
    const shared = {
      pivot: { value: new Vector3(...toScene(shape.pivot)) },
      turn: { value: this.turn },
      lift: { value: this.lift },
      head: { value: head }
    }
    const flat = {
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide
    }
    const relief = this.relief()
    const skull = new ShaderMaterial({
      ...flat,
      uniforms: shared,
      vertexShader: HEAD_VERTEX,
      fragmentShader: HEAD_FRAGMENT
    })
    const face = this.face()
    const [skin, inside] = [false, true].map(
      (within) =>
        new ShaderMaterial({
          ...flat,
          uniforms: {
            ...shared,
            shapes: { value: shapes },
            mouth: { value: this.mouth },
            gaze: { value: this.gaze }
          },
          vertexShader: FACE_VERTEX,
          fragmentShader: faceFragment(within)
        })
    )
    const over = new Mesh(face, [skin, inside])
    over.renderOrder = 1
    this.group.add(new Mesh(relief, skull), over)
    // The shaders move the points, so the plain outline says nothing about what is in view.
    for (const part of this.group.children) part.frustumCulled = false
    this.parts = [relief, skull, face, skin, inside, head, shapes]
  }

  private relief(): BufferGeometry {
    const { grid, box, relief } = this.shape
    const [left, top, side] = box
    const points: number[] = []
    const uv: number[] = []
    const triangles: number[] = []
    for (let row = 0; row <= grid; row++)
      for (let column = 0; column <= grid; column++) {
        const here = row * (grid + 1) + column
        points.push(left + (column / grid) * side, top + (row / grid) * side, relief.z[here])
        uv.push(column / grid, 1 - row / grid)
        if (row === grid || column === grid) continue
        const below = here + grid + 1
        triangles.push(here, below, here + 1, here + 1, below, below + 1)
      }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', attribute(toScene(points), 3))
    geometry.setAttribute('uv', attribute(uv, 2))
    geometry.setAttribute('share', attribute(relief.w, 1))
    geometry.setIndex(triangles)
    return geometry
  }

  private face(): BufferGeometry {
    const { p, uv, w, m, e, iris, soft, tri, inner, shapes } = this.shape
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', attribute(toScene(p), 3))
    geometry.setAttribute('uv', attribute(fromBelow(uv), 2))
    geometry.setAttribute('share', attribute(w, 1))
    geometry.setAttribute(
      'mask',
      attribute(
        m.flatMap((v, i) => [v, e[i], iris[i], soft[i]]),
        4
      )
    )
    geometry.setAttribute('moveA', attribute(upwards(shapes.a.d), 3))
    geometry.setAttribute('moveE', attribute(upwards(shapes.e.d), 3))
    geometry.setAttribute('moveO', attribute(upwards(shapes.o.d), 3))
    geometry.setAttribute('moveC', attribute(upwards(shapes.c.d), 3))
    geometry.setAttribute('atAE', attribute(pairs(shapes.a.uv, shapes.e.uv), 4))
    geometry.setAttribute('atOC', attribute(pairs(shapes.o.uv, shapes.c.uv), 4))
    geometry.setIndex(tri)
    geometry.addGroup(0, tri.length - inner * 3, 0)
    geometry.addGroup(tri.length - inner * 3, inner * 3, 1)
    return geometry
  }

  dispose(): void {
    for (const part of this.parts) part.dispose()
  }
}
