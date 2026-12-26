// Runs on the audio thread: turns the microphone into chunks of a tenth of a second, 16-bit.
/* global AudioWorkletProcessor, registerProcessor */
class LiveMic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Int16Array(1600)
    this.used = 0
  }

  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- plain JS worklet
  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    for (const sample of samples) {
      this.chunk[this.used++] = Math.max(-1, Math.min(1, sample)) * 32767
      if (this.used === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer])
        this.chunk = new Int16Array(1600)
        this.used = 0
      }
    }
    return true
  }
}
registerProcessor('live-mic', LiveMic)
