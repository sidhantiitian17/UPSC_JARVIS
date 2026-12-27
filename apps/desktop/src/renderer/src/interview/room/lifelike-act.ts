import {
  LinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  VideoTexture,
  type Scene
} from 'three'
import type { Act } from './acts'
import { ROOM } from './lifelike-head'

/** A short clip of one member, cut from the room's picture. It begins and ends with that very picture. */
export type Clip = Act & {
  /** Left, top, width and height in the room's picture. */
  box: [number, number, number, number]
  /** The clip as `data:video/webm;base64,…`. */
  video: string
}

const FADE_S = 0.35
const PATIENCE_S = 3 // for the first picture of a clip
const EDGE = 26 // pixels of the picture over which the clip melts into the room

const VERTEX = `
varying vec2 at;
void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const FRAGMENT = `
uniform sampler2D clip; uniform vec2 edge; uniform float shown; varying vec2 at;
void main() {
  vec2 inside = smoothstep(vec2(0.0), edge, at) * smoothstep(vec2(0.0), edge, 1.0 - at);
  gl_FragColor = vec4(texture2D(clip, at).rgb, inside.x * inside.y * shown);
}`

/** A packaged page may play a video only from memory, not from text. */
function toAddress(data: string): string {
  const [head, body] = data.split(',')
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: head.slice(5).split(';')[0] }))
}

/** Plays one clip over its member. When the clip cannot play, nothing shows and the member sits still. */
export class ActPlayer {
  private readonly address: string
  private readonly video = document.createElement('video')
  private readonly texture: VideoTexture
  private readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>
  private state: 'idle' | 'starting' | 'playing' | 'leaving' = 'idle'
  private waited = 0

  constructor(
    readonly clip: Clip,
    private readonly scene: Scene
  ) {
    this.address = toAddress(clip.video)
    Object.assign(this.video, {
      muted: true,
      playsInline: true,
      preload: 'auto',
      src: this.address
    })
    this.texture = new VideoTexture(this.video)
    this.texture.colorSpace = LinearSRGBColorSpace
    this.texture.minFilter = LinearFilter
    const [left, top, w, h] = clip.box
    this.mesh = new Mesh(
      new PlaneGeometry(w, h),
      new ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          clip: { value: this.texture },
          edge: { value: new Vector2(EDGE / w, EDGE / h) },
          shown: { value: 0 }
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT
      })
    )
    this.mesh.position.set(left + w / 2 - ROOM.w / 2, ROOM.h / 2 - top - h / 2, 0)
    this.mesh.renderOrder = 2 // over the heads
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  start(): void {
    this.state = 'starting'
    this.waited = 0
    this.video.currentTime = 0
    this.video.play().catch(() => this.stop())
  }

  /** Leaves early, because this member begins to ask. */
  leave(): void {
    if (this.state !== 'idle') this.state = 'leaving'
  }

  /** True while the clip still shows. */
  step(dt: number): boolean {
    if (this.state === 'idle') return false
    const { shown } = this.mesh.material.uniforms
    if (this.state === 'starting' && this.video.readyState >= 2 && this.video.currentTime > 0)
      this.state = 'playing'
    if (this.state === 'starting' && (this.waited += dt) > PATIENCE_S) this.leave()
    if (this.video.error || this.video.duration - this.video.currentTime < FADE_S) this.leave()
    const going = this.state === 'playing' ? 1 : this.state === 'leaving' ? -1 : 0
    shown.value = Math.max(0, Math.min(1, shown.value + (going * dt) / FADE_S))
    this.mesh.visible = shown.value > 0
    if (going < 0 && !shown.value) this.stop()
    return (this.state as string) !== 'idle'
  }

  private stop(): void {
    this.video.pause()
    this.mesh.visible = false
    this.state = 'idle'
  }

  dispose(): void {
    this.stop()
    this.video.removeAttribute('src')
    this.video.load()
    URL.revokeObjectURL(this.address)
    this.scene.remove(this.mesh)
    this.texture.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
