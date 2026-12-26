import workletUrl from './mic-worklet.js?url&no-inline'
import { fromBase64 } from './sender'

export type Mic = { stop: () => void }
export type Player = { play: (pcm: string) => void; drop: () => void; close: () => void }

const HEARD_RATE = 16000
const SPOKEN_RATE = 24000

/** Opens the microphone. Echo cancelling keeps the interviewer's own voice out of the answer. */
export async function openMic(onChunk: (chunk: Int16Array) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1
    },
    video: false
  })
  const context = new AudioContext({ sampleRate: HEARD_RATE })
  const stop = (): void => {
    stream.getTracks().forEach((track) => track.stop())
    if (context.state !== 'closed') void context.close()
  }
  try {
    await context.audioWorklet.addModule(workletUrl)
    const node = new AudioWorkletNode(context, 'live-mic', { numberOfOutputs: 0 })
    node.port.onmessage = (event: MessageEvent<Int16Array>) => onChunk(event.data)
    context.createMediaStreamSource(stream).connect(node)
    return { stop }
  } catch (error) {
    stop()
    throw error
  }
}

/** Plays the interviewer's voice piece after piece. `drop` forgets everything not yet heard. */
export function createPlayer(): Player {
  const context = new AudioContext()
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0
  return {
    play(pcm) {
      const bytes = fromBase64(pcm)
      const samples = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
      if (!samples.length) return
      const buffer = context.createBuffer(1, samples.length, SPOKEN_RATE)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => playing.delete(source)
      playing.add(source)
      next = Math.max(next, context.currentTime + 0.05)
      source.start(next)
      next += buffer.duration
    },
    drop() {
      playing.forEach((source) => source.stop())
      playing.clear()
      next = 0
    },
    close() {
      this.drop()
      void context.close()
    }
  }
}
