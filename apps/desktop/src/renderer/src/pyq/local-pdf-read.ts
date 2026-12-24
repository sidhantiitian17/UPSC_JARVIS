export function readLocalPdfFile(file: File): {
  promise: Promise<ArrayBuffer>
  cancel: () => void
} {
  const reader = new FileReader()
  let rejectRead: (reason: Error) => void = () => undefined
  const release = (): void => {
    reader.onload = null
    reader.onerror = null
    reader.onabort = null
  }
  const promise = new Promise<ArrayBuffer>((resolve, reject) => {
    rejectRead = reject
    reader.onload = () => {
      const result = reader.result
      release()
      if (result instanceof ArrayBuffer) resolve(result)
      else reject(new Error('File could not be read.'))
    }
    reader.onerror = reader.onabort = () => {
      release()
      reject(new Error('File could not be read.'))
    }
    try {
      reader.readAsArrayBuffer(file)
    } catch (error) {
      release()
      reject(error)
    }
  })
  return {
    promise,
    cancel: () => {
      release()
      rejectRead(new Error('Local read cancelled.'))
      try {
        reader.abort()
      } catch {
        // The read is already invalidated; no stale result can proceed.
      }
    }
  }
}
