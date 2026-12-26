import chair from './lifelike/chair.json?raw'
import chairHead from './lifelike/chair_head.webp?inline'
import chairReads from './lifelike/chair_page.webm?inline'
import chairShapes from './lifelike/chair_shapes.webp?inline'
import m2 from './lifelike/m2.json?raw'
import m2Head from './lifelike/m2_head.webp?inline'
import m2Writes from './lifelike/m2_write.webm?inline'
import m2Shapes from './lifelike/m2_shapes.webp?inline'
import m3 from './lifelike/m3.json?raw'
import m3Head from './lifelike/m3_head.webp?inline'
import m3Touches from './lifelike/m3_glasses.webm?inline'
import m3Shapes from './lifelike/m3_shapes.webp?inline'
import plate from './lifelike/plate.webp?inline'
import w1 from './lifelike/w1.json?raw'
import w1Head from './lifelike/w1_head.webp?inline'
import w1Writes from './lifelike/w1_write.webm?inline'
import w1Shapes from './lifelike/w1_shapes.webp?inline'
import w2 from './lifelike/w2.json?raw'
import w2Head from './lifelike/w2_head.webp?inline'
import w2Writes from './lifelike/w2_write.webm?inline'
import w2Shapes from './lifelike/w2_shapes.webp?inline'
import type { Clip } from './lifelike-act'

export type ShapeName = 'a' | 'e' | 'o' | 'c' // aa, ee, oo, and the eyes closed
/** One head. Points are in pixels of the room's picture, with depth towards the viewer. */
export type HeadShape = {
  /** Left, top and side of the head's square. */
  box: [number, number, number]
  /** Where the head turns on the neck. */
  pivot: [number, number, number]
  /** Forehead to chin. */
  face: number
  eyes: [number, number]
  /** Cells along one side of the relief, its depth, and how far each point goes along with the head. */
  grid: number
  relief: { z: number[]; w: number[] }
  /** The points of the face: place, picture position, and shares in the head, mouth, eyes, iris and soft edge. */
  p: number[]
  uv: number[]
  w: number[]
  m: number[]
  e: number[]
  iris: number[]
  soft: number[]
  /** Triangles of the face. The last `inner` ones are the inside of the mouth. */
  tri: number[]
  inner: number
  shapes: Record<ShapeName, { d: number[]; uv: number[] }>
}
export type Head = { shape: HeadShape; head: string; shapes: string }

const read = (json: string, head: string, shapes: string): Head => ({
  shape: JSON.parse(json) as HeadShape,
  head,
  shapes
})

// The pictures are inside this file as text, because a packaged page may not hand file pictures to 3D.
export const PLATE = plate
export const HEADS: Record<string, Head> = {
  w1: read(w1, w1Head, w1Shapes),
  m2: read(m2, m2Head, m2Shapes),
  chair: read(chair, chairHead, chairShapes),
  w2: read(w2, w2Head, w2Shapes),
  m3: read(m3, m3Head, m3Shapes)
}

/** What a member does now and then. Each clip begins and ends with the room's picture inside its box. */
export const CLIPS: Clip[] = [
  { name: 'note', member: 'm2', writes: true, box: [400, 340, 390, 585], video: m2Writes },
  { name: 'page', member: 'chair', writes: true, box: [752, 336, 420, 630], video: chairReads },
  { name: 'note', member: 'w1', writes: true, box: [24, 360, 406, 580], video: w1Writes },
  { name: 'note', member: 'w2', writes: true, box: [1128, 370, 378, 540], video: w2Writes },
  { name: 'glasses', member: 'm3', writes: false, box: [1424, 340, 476, 612], video: m3Touches }
]
