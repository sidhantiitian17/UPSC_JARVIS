import { FaceLandmarker, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import type { Sample } from './vision'

const degrees = 180 / Math.PI
function visible(point: NormalizedLandmark): boolean {
  return point.visibility >= 0.5 && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
}

type Detector = { sample: (video: HTMLVideoElement) => Sample | null; close: () => void }
export async function createDetector(models: {
  face: Uint8Array
  pose: Uint8Array
}): Promise<Detector> {
  const wasm = { wasmLoaderPath, wasmBinaryPath }
  const face = await FaceLandmarker.createFromOptions(wasm, {
    baseOptions: { modelAssetBuffer: models.face },
    runningMode: 'VIDEO',
    outputFacialTransformationMatrixes: true
  })
  let pose: PoseLandmarker
  try {
    pose = await PoseLandmarker.createFromOptions(wasm, {
      baseOptions: { modelAssetBuffer: models.pose },
      // Independent samples avoid tracker drift on occluded, stationary wrists.
      runningMode: 'IMAGE'
    })
  } catch (error) {
    face.close()
    throw error
  }
  return {
    close() {
      face.close()
      pose.close()
    },
    sample(video) {
      const now = performance.now()
      const result = face.detectForVideo(video, now)
      const eyes = result.faceLandmarks[0]
      const m = result.facialTransformationMatrixes[0]?.data
      if (!eyes || !m) return null
      const body = pose.detect(video).landmarks[0]
      if (!body || !visible(body[11]) || !visible(body[12])) return null
      const aspect = video.videoHeight / video.videoWidth
      const left = body[11],
        right = body[12]
      const width = Math.hypot(left.x - right.x, (left.y - right.y) * aspect)
      if (width < 0.08) return null
      const cx = (left.x + right.x) / 2,
        cy = (left.y + right.y) / 2
      // Iris displacement from eye corners, normalized by eye width.
      function iris(center: number, a: number, b: number): number[] {
        const span = Math.max(0.001, Math.abs(eyes[a].x - eyes[b].x))
        return [
          (eyes[center].x - (eyes[a].x + eyes[b].x) / 2) / span,
          ((eyes[center].y - (eyes[a].y + eyes[b].y) / 2) * aspect) / span
        ]
      }
      const one = iris(468, 33, 133),
        two = iris(473, 362, 263)
      return {
        gazeX: (one[0] + two[0]) / 2,
        gazeY: (one[1] + two[1]) / 2,
        yaw: degrees * Math.atan2(-m[2], Math.hypot(m[0], m[1])),
        pitch: degrees * Math.atan2(m[6], m[10]),
        roll: degrees * Math.atan2(m[1], m[0]),
        tilt: degrees * Math.atan2((left.y - right.y) * aspect, left.x - right.x),
        lean: (body[0].x - cx) / width,
        hands: [15, 16].map((index) => {
          const hand = body[index]
          return visible(hand)
            ? { x: (hand.x - cx) / width, y: ((hand.y - cy) * aspect) / width }
            : null
        })
      }
    }
  }
}
