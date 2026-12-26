/** The service takes at most half a second of 16 kHz mono PCM16 in one request. */
export const MAX_BYTES = 16000
const MAX_WAITING = 50 // chunks of a tenth of a second

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

export type Sender = { push: (chunk: Int16Array) => void; close: () => void }

/** Sends the microphone's sound in order, one request at a time. A slow line loses the oldest sound. */
export function createSender(interview: string): Sender {
  const waiting: Int16Array[] = []
  let busy = false
  let closed = false

  function take(): Uint8Array {
    const parts: Int16Array[] = []
    let size = 0
    while (waiting.length && size + waiting[0].byteLength <= MAX_BYTES) {
      const next = waiting.shift()!
      parts.push(next)
      size += next.byteLength
    }
    const all = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
      all.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), at)
      at += part.byteLength
    }
    return all
  }
  async function run(): Promise<void> {
    if (busy) return
    busy = true
    while (waiting.length && !closed) {
      const body = { pcm: toBase64(take()) }
      // Straight to the bridge: this is no saved data, so nothing on screen has to reload.
      // A failure needs no message here; the events of the interview say when it is over.
      await window.jarvis
        .api({ method: 'POST', path: `/interview/live/${interview}/audio`, body })
        .catch(() => undefined)
    }
    busy = false
  }
  return {
    push(chunk) {
      if (closed) return
      waiting.push(chunk)
      if (waiting.length > MAX_WAITING) waiting.shift()
      void run()
    },
    close() {
      closed = true
      waiting.length = 0
    }
  }
}
