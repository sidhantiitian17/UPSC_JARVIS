/** Types for the renderer <-> main <-> sidecar bridge (the token never reaches the renderer). */
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

export type ApiRequest = { method: ApiMethod; path: string; body?: unknown }
export type ApiResponse = { status: number; body: unknown }
export type SidecarState = { ready: boolean; error?: string }

/** Secrets live encrypted in the main process (Electron safeStorage); the renderer can only write/delete. */
export type SecretsApi = {
  set: (name: string, value: string) => Promise<void>
  delete: (name: string) => Promise<void>
  names: () => Promise<string[]>
}

/** Pet companion bridge. Every call is best-effort: the pet being absent must never break studying. */
export type PetApi = {
  event: (name: string, ctx?: { retentionPct?: number; level?: number }) => Promise<boolean>
  setMode: (mode: string) => Promise<void>
  status: () => Promise<{ available: boolean; mode: string }>
  test: () => Promise<boolean>
}

/** Focus Guard bridge: the renderer only says whether the guard is on and whether a focus block is running. */
export type FocusApi = {
  setEnabled: (on: boolean) => Promise<void>
  setSession: (on: boolean) => Promise<void>
}

/** Native-dialog-only private ZIP export. No destination or backup capability is accepted from the renderer. */
export type BackupExportResult =
  | { kind: 'saved'; path: string }
  | { kind: 'cancelled' | 'busy' | 'exists' | 'invalid' | 'unavailable' | 'error' }

/** Native-dialog-only restore to a new DB. No profile switch, archive or capability is exposed. */
export type BackupRestoreResult =
  | { kind: 'restored'; path: string }
  | { kind: 'cancelled' | 'busy' | 'exists' | 'invalid' | 'unavailable' | 'error' }

/** Native-picked foreground folder preview; no absolute paths, contents, or hashes cross the bridge. */
export type LocalDocumentInboxResult =
  | {
      status: 'ok'
      documents: { name: string; bytes: number }[]
      duplicateCount: number
      limited: boolean
    }
  | { status: 'cancelled' | 'busy' | 'unavailable' }
