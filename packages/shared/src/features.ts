import type { paths } from './api'
import type { ApiRequest, BackupExportResult, BackupRestoreResult } from './ipc'

type Recover = paths['/pyq/repair/booklet']['post']
type Verify = paths['/pyq/questions/{qid}/verify']['post']
export type RecoverRequest = Recover['requestBody']['content']['application/json']
export type RecoverResult = Recover['responses'][200]['content']['application/json']
export type VerifyResult = Verify['responses'][200]['content']['application/json']

/** Proposed endpoint only. The sidecar must independently check publisher permissions. */
export type LiveFeedRequest = { source_id: string; opt_in: true }
export type LiveFeedResult =
  | { kind: 'refreshed'; imported: number; duplicates: number }
  | { kind: 'blocked' | 'unavailable' | 'invalid' }

export const featureRequests = {
  recover: (body: RecoverRequest) =>
    ({ method: 'POST', path: '/pyq/repair/booklet', body }) satisfies ApiRequest,
  verify: (qid: Verify['parameters']['path']['qid']) =>
    ({
      method: 'POST',
      path: `/pyq/questions/${encodeURIComponent(qid)}/verify`
    }) satisfies ApiRequest,
  refresh: (sourceId: string, optIn: true) =>
    ({
      method: 'POST',
      path: '/current-affairs/refresh',
      body: { source_id: sourceId, opt_in: optIn } satisfies LiveFeedRequest
    }) satisfies ApiRequest
}

type Turn = { turnId: string; privacyGeneration: number }
type MicFailure = { kind: 'denied' | 'unavailable' | 'cancelled' | 'stale' }
export type InterviewMicApi = {
  start: (turn: {
    turnId: string
    privacyGeneration: number
    consent: true
  }) => Promise<{ kind: 'started' } | MicFailure>
  stop: (turn: Turn) => Promise<{ kind: 'transcribed'; text: string } | MicFailure>
  cancel: (turn: Turn) => Promise<void>
}

export const browserPreferences = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false
})

type Bounds = { x: number; y: number; width: number; height: number }
export type FocusBrowserApi = {
  breakTime: (action?: 'start' | 'end') => Promise<{ remaining: number; cooldown: number }>
  onShorts: (listener: () => void) => () => void
  open: (
    url: string,
    bounds: Bounds,
    pauseAds?: boolean
  ) => Promise<{ kind: 'shorts' | 'opened' | 'blocked' | 'unavailable' }>
  resize: (bounds: Bounds) => Promise<void>
  close: () => Promise<void>
}

declare module './ipc-ext/index' {
  interface IpcExtensions {
    'interview-mic': InterviewMicApi
    'focus-browser': FocusBrowserApi
  }
}

export type StudyBackupApi = {
  exportStudyBackup: () => Promise<BackupExportResult>
  restoreStudyBackup: () => Promise<BackupRestoreResult>
}

export type PlayerSource = 'youtube' | 'music'
export type PlayerResult = { source: PlayerSource; videoId: string; title: string }
export type PlayerState = PlayerResult & { playing: boolean; locked: boolean }

/** Commands reject on invalid input or failure. No active player returns null. */
export type PlayerApi = {
  search(source: PlayerSource, query: string): Promise<PlayerResult[]>
  open(source: PlayerSource, videoId: string): Promise<PlayerState | null>
  play(): Promise<PlayerState | null>
  pause(): Promise<PlayerState | null>
  next(): Promise<PlayerState | null>
  nowPlaying(): Promise<PlayerState | null>
}

export type DesktopPlayerApi = PlayerApi & {
  shorts(enabled?: boolean): Promise<boolean>
  display(source: PlayerSource, bounds: Bounds | null): Promise<void>
  stop(): Promise<void>
}

declare module './ipc-ext/index' {
  interface IpcExtensions {
    player: DesktopPlayerApi
  }
}
