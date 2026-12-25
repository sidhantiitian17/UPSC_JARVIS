import type { BackupRestoreResult } from '@jarvis/shared'
import type { FullCopyChoices, FullCopyPlan } from '@jarvis/shared/src/ipc-ext/study-profile'
import { backupServiceBase, type BackupServiceOptions } from './study-backup'

export type FullPreview = {
  format_version: 2
  schema_version: number
  current_schema_version: number
  database_bytes: number
  pdfs: number
  pdf_bytes: number
  notes: number
  note_bytes: number
  lectures: boolean
  manifest_sha256: string
}
export type FullInspect =
  { kind: 'full'; preview: FullPreview } | { kind: 'invalid' | 'unavailable' | 'error' }
type Counts = { pdfs: number; notes: number; left_out: number }
export type FullWrite =
  | ({ kind: 'saved' } & Counts)
  | { kind: 'exists' | 'invalid' | 'busy' | 'unavailable' }
  | { kind: 'error'; message?: string }
export type Stage = { kind: 'staged' } | { kind: 'invalid' | 'error'; message?: string }

const whole = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const NUMBERS = [
  'schema_version',
  'current_schema_version',
  'database_bytes',
  'pdfs',
  'pdf_bytes',
  'notes',
  'note_bytes'
]

function isFullPreview(value: unknown): value is FullPreview {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return (
    Object.keys(p).length === 10 &&
    p.format_version === 2 &&
    NUMBERS.every((key) => whole(p[key])) &&
    typeof p.lectures === 'boolean' &&
    typeof p.manifest_sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(p.manifest_sha256)
  )
}

type Job = {
  state: string
  done: number
  total: number
  result: Counts | null
  message: string | null
}

export type FullCopyClient = {
  progress: () => { done: number; total: number } | null
  message: () => string | null
  plan: () => Promise<Omit<FullCopyPlan, 'lectures'> | null>
  create: (
    output: string,
    choices: FullCopyChoices,
    lectures: object[] | null
  ) => Promise<FullWrite>
  inspect: (archive: string) => Promise<FullInspect>
  restore: (
    archive: string,
    output: string,
    preview: FullPreview
  ) => Promise<Exclude<BackupRestoreResult['kind'], 'cancelled'>>
  stage: (database: string, profile: string) => Promise<Stage>
}

/** Main→sidecar calls for full copies and profile staging. Long work is a job that is polled. */
export function createFullCopyClient(
  { baseUrl, token, backupToken, fetchImpl }: BackupServiceOptions,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): FullCopyClient {
  const base = backupServiceBase(baseUrl)
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Jarvis-Backup-Token': backupToken
  }
  const call = (method: 'GET' | 'POST', path: string, body?: object): Promise<Response> =>
    fetchImpl(new URL(path, base).href, {
      method,
      headers,
      redirect: 'error',
      ...(body ? { body: JSON.stringify(body) } : {})
    })
  let progress: { done: number; total: number } | null = null
  let message: string | null = null

  async function detail(res: Response): Promise<string | undefined> {
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null
    return typeof body?.detail === 'string' ? body.detail.slice(0, 300) : undefined
  }

  async function run(path: string, body: object): Promise<FullWrite> {
    message = null
    progress = { done: 0, total: 0 }
    try {
      const started = await call('POST', path, body)
      if (started.status === 409) {
        const why = await detail(started)
        return { kind: why?.startsWith('Another') ? 'busy' : 'exists' }
      }
      if (started.status === 422) return { kind: 'invalid' }
      if (started.status === 503) return { kind: 'unavailable' }
      if (started.status !== 200) return { kind: 'error' }
      for (let misses = 0; misses < 10;) {
        await sleep(400)
        const job = await call('GET', '/privacy/backup/full/job')
          .then((res) => (res.status === 200 ? (res.json() as Promise<Job>) : null))
          .catch(() => null)
        if (!job) {
          misses += 1
          continue
        }
        misses = 0
        if (job.state === 'running') {
          progress = { done: job.done, total: job.total }
          continue
        }
        if (job.state === 'done' && job.result) return { kind: 'saved', ...job.result }
        message = job.message
        return { kind: 'error', ...(job.message ? { message: job.message } : {}) }
      }
      return { kind: 'error' } // It may still finish, so never claim that no file exists.
    } catch {
      return { kind: 'error' }
    } finally {
      progress = null
    }
  }

  return {
    progress: () => progress,
    message: () => message,

    async plan(): Promise<Omit<FullCopyPlan, 'lectures'> | null> {
      try {
        const res = await call('POST', '/privacy/backup/full/plan')
        return res.status === 200 ? ((await res.json()) as Omit<FullCopyPlan, 'lectures'>) : null
      } catch {
        return null
      }
    },

    create: (output: string, choices: FullCopyChoices, lectures: object[] | null) =>
      run('/privacy/backup/full', { output, ...choices, lectures }),

    async inspect(archive: string): Promise<FullInspect> {
      message = null
      try {
        const res = await call('POST', '/privacy/backup/full/inspect', { archive })
        if (res.status === 422) return { kind: 'invalid' }
        if (res.status === 503) return { kind: 'unavailable' }
        const preview: unknown = res.status === 200 ? await res.json() : null
        return isFullPreview(preview) ? { kind: 'full', preview } : { kind: 'error' }
      } catch {
        return { kind: 'error' }
      }
    },

    async restore(
      archive: string,
      output: string,
      preview: FullPreview
    ): Promise<Exclude<BackupRestoreResult['kind'], 'cancelled'>> {
      const done = await run('/privacy/backup/full/restore', {
        archive,
        output,
        preview,
        // The owner confirmed this exact preview, which names both schemas.
        ...(preview.schema_version < preview.current_schema_version
          ? { approve_upgrade: true }
          : {})
      })
      return done.kind === 'saved' ? 'restored' : done.kind
    },

    async stage(database: string, profile: string): Promise<Stage> {
      try {
        const res = await call('POST', '/privacy/profile', { database, profile })
        if (res.status === 200) return { kind: 'staged' }
        return { kind: res.status === 422 ? 'invalid' : 'error', message: await detail(res) }
      } catch {
        return { kind: 'error' }
      }
    }
  }
}
