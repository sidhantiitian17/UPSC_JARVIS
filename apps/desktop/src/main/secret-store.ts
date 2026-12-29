import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

export type SafeStorageLike = {
  isEncryptionAvailable: () => boolean
  encryptString: (plain: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

export const isValidSecretName = (name: string): boolean => /^[a-z][a-z0-9_]{0,63}$/.test(name)

type Items = Record<string, string>

/**
 * API keys encrypted with the OS keystore (Windows DPAPI via Electron safeStorage).
 * If encryption is unavailable we refuse to store: there is deliberately NO plaintext fallback.
 */
export function createSecretStore({
  dir,
  safeStorage
}: {
  dir: string
  safeStorage: SafeStorageLike
}): {
  set: (name: string, value: string) => void
  delete: (name: string) => void
  names: () => string[]
  getAll: () => Record<string, string>
} {
  const file = join(dir, 'secrets.json')

  const load = (forWrite = false): Items => {
    let text: string | undefined
    try {
      text = readFileSync(file, 'utf-8')
    } catch (error) {
      if (!forWrite || (error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    }
    // Report a failed read without passing file paths to the renderer.
    if (text === undefined) throw new Error('secret-store-unreadable')
    try {
      const raw = JSON.parse(text)
      if (forWrite) {
        // Only an empty legacy array can safely be treated as an empty store.
        if (raw?.version !== 1 || Object.keys(raw).length !== 2) throw new Error()
        if (Array.isArray(raw.items) && raw.items.length === 0) return {}
      }
      if (!raw?.items || typeof raw.items !== 'object' || Array.isArray(raw.items))
        throw new Error()
      const entries = Object.entries(raw.items)
      if (
        forWrite &&
        entries.some(([key, value]) => !isValidSecretName(key) || typeof value !== 'string')
      )
        throw new Error()
      return Object.fromEntries(entries.filter(([, value]) => typeof value === 'string')) as Items
    } catch {
      // Never copy untrusted bytes, leak parser text or silently replace other credentials.
      if (forWrite) throw new Error('secret-store-unreadable')
      return {}
    }
  }

  const save = (items: Items): void => {
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, items }), { mode: 0o600 })
    renameSync(tmp, file)
  }

  return {
    set(name, value) {
      if (!isValidSecretName(name)) throw new Error('invalid secret name')
      if (typeof value !== 'string' || value.length === 0 || value.length > 4096)
        throw new Error('invalid secret value')
      if (!safeStorage.isEncryptionAvailable()) throw new Error('encryption-unavailable')
      const items = load(true)
      items[name] = safeStorage.encryptString(value).toString('base64')
      save(items)
    },
    delete(name) {
      if (!isValidSecretName(name)) throw new Error('invalid secret name')
      const items = load(true)
      delete items[name]
      save(items)
    },
    names: () => Object.keys(load()).sort(),
    getAll() {
      const out: Record<string, string> = {}
      for (const [name, enc] of Object.entries(load())) {
        try {
          out[name] = safeStorage.decryptString(Buffer.from(enc, 'base64'))
        } catch {
          /* undecryptable entry (e.g. other OS user): skip */
        }
      }
      return out
    }
  }
}
