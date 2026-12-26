import type { InterviewMicApi } from '@jarvis/shared'

type Turn = Parameters<InterviewMicApi['cancel']>[0]
type Mic = Pick<InterviewMicApi, 'start' | 'cancel'>
type Listener = {
  recording: () => void
  stopping: () => void
  /** The finished recording. Call `mic.stop` or `cancel` after this. */
  clip: (clip: Blob) => void
  failed: () => void
}
export type VoiceClip = {
  stop: () => void
  /** Releases the microphone and ends the turn in the main process. No listener is called after it. */
  cancel: () => void
}

export function canRecord(): boolean {
  return !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
}

/** Records one clip of up to 60 seconds. The caller has the owner's consent for this turn. */
export function recordClip(mic: Mic, turn: Turn, on: Listener): VoiceClip {
  let active = true
  let stream: MediaStream | undefined
  let recorder: MediaRecorder | undefined
  const chunks: Blob[] = []
  let timer = setTimeout(fail, 10000)

  function release(): void {
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = undefined
  }
  function cancel(): void {
    if (!active) return
    active = false
    if (recorder?.state === 'recording') recorder.stop()
    release()
    void mic.cancel(turn).catch(() => {})
  }
  function fail(): void {
    if (!active) return
    cancel()
    on.failed()
  }
  function stop(): void {
    if (!active || !recorder) return
    on.stopping()
    recorder.stop()
    release()
  }
  async function run(): Promise<void> {
    const result = await mic.start({ ...turn, consent: true })
    if (!active) return
    if (result.kind !== 'started') return fail()
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
    if (!active) return release()
    recorder = new MediaRecorder(stream)
    const current = recorder
    current.onerror = fail
    current.ondataavailable = (e) => {
      if (active && e.data.size) chunks.push(e.data)
    }
    current.onstop = () => {
      if (!active) return
      release()
      if (!chunks.length) return fail()
      on.clip(new Blob(chunks, { type: current.mimeType }))
    }
    current.start()
    clearTimeout(timer)
    timer = setTimeout(stop, 60000)
    on.recording()
  }
  run().catch(fail)
  return { stop, cancel }
}

/** The clip as 16 kHz mono samples, the only form the offline speech program takes. */
export async function pcm16(clip: Blob): Promise<ArrayBuffer> {
  const context = new OfflineAudioContext(1, 1, 16000)
  const audio = await context.decodeAudioData(await clip.arrayBuffer())
  const channel = audio.getChannelData(0).subarray(0, 60 * 16000)
  return Int16Array.from(channel, (sample) => Math.max(-32768, Math.min(32767, sample * 32768)))
    .buffer
}
