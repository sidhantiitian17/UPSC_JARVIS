/** Main-only adapter. The production host intentionally supplies no worker yet. */
import type { AcpByteTransport, ApprovedStudyTurn } from './acp-client'

type Kind = 'not_connected' | 'ready' | 'busy' | 'auth_required'
type Result =
  | { kind: 'answer'; text: string }
  | {
      kind:
        | 'not_connected'
        | 'busy'
        | 'auth_required'
        | 'invalid_input'
        | 'context_unavailable'
        | 'cancelled'
        | 'failed'
    }
type Request = { requestId: string; question: string; approved: true }
type Worker = { workspace: string; open(): AcpByteTransport }
type Options = {
  /** Set only in trusted host code after isolation and native-worker proof, never from IPC. */
  worker?: Worker
  readContext(): Promise<unknown>
  runTurn(open: () => AcpByteTransport, input: ApprovedStudyTurn): Promise<{ text: string }>
}
type Active = { owner: number; requestId: string; abort: AbortController }

function parseRequest(value: unknown): Request | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (
    Object.keys(r).length !== 3 ||
    typeof r.requestId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(r.requestId) ||
    r.approved !== true ||
    typeof r.question !== 'string' ||
    !r.question.trim() ||
    new TextEncoder().encode(r.question).length > 1024 ||
    r.question.includes('\0')
  )
    return null
  return { requestId: r.requestId, question: r.question, approved: true }
}

function localDay(): string {
  const d = new Date()
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}

function project(value: unknown): ApprovedStudyTurn['facts'] | null {
  if (
    typeof value !== 'object' ||
    !value ||
    !('local_date' in value) ||
    value.local_date !== localDay() ||
    !('facts' in value) ||
    typeof value.facts !== 'object' ||
    !value.facts
  )
    return null
  const facts = value.facts as Record<string, unknown>
  const names = [
    'ended_sessions',
    'source_checked_gate_passes',
    'review_ratings',
    'scored_pyq_attempts',
    'mains_submissions'
  ] as const
  if (Object.keys(facts).length !== 6 || typeof facts.plan_committed !== 'boolean') return null
  const result = { plan_committed: facts.plan_committed } as ApprovedStudyTurn['facts']
  for (const key of names) {
    const n = facts[key]
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 1_000_000) return null
    result[key] = n
  }
  return result
}

async function readWithCancel(read: Options['readContext'], signal: AbortSignal): Promise<unknown> {
  if (signal.aborted) throw Error('cancelled')
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error('timeout')), 3000)
    abort = () => reject(Error('cancelled'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([Promise.resolve().then(read), stopped])
  } finally {
    if (timer) clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
  }
}

export function createAgyBrain(options: Options): {
  status(): { kind: Kind }
  ask(owner: number, value: unknown): Promise<Result>
  cancel(owner: number, requestId: unknown): boolean
  cancelOwner(owner: number): void
} {
  let active: Active | null = null
  let authRequired = false
  const worker = options.worker
  return {
    status() {
      return {
        kind: !worker ? 'not_connected' : active ? 'busy' : authRequired ? 'auth_required' : 'ready'
      }
    },
    async ask(owner, value) {
      const req = parseRequest(value)
      if (!req) return { kind: 'invalid_input' }
      if (!worker) return { kind: 'not_connected' }
      if (active) return { kind: 'busy' }
      if (authRequired) return { kind: 'auth_required' }
      const abort = new AbortController()
      const turn: Active = { owner, requestId: req.requestId, abort }
      active = turn
      try {
        const raw = await readWithCancel(options.readContext, abort.signal)
        if (abort.signal.aborted) return { kind: 'cancelled' }
        const facts = project(raw)
        if (!facts) return { kind: 'context_unavailable' }
        try {
          const result = await options.runTurn(() => worker.open(), {
            question: req.question,
            facts,
            approved: true,
            workspace: worker.workspace,
            signal: abort.signal
          })
          if (abort.signal.aborted) return { kind: 'cancelled' }
          if (
            typeof result.text !== 'string' ||
            !result.text.trim() ||
            new TextEncoder().encode(result.text).length > 16 * 1024
          )
            return { kind: 'failed' }
          return { kind: 'answer', text: result.text }
        } catch (error) {
          if (abort.signal.aborted) return { kind: 'cancelled' }
          if (
            typeof error === 'object' &&
            error &&
            'code' in error &&
            error.code === 'auth_required'
          ) {
            authRequired = true
            return { kind: 'auth_required' }
          }
          return { kind: 'failed' }
        }
      } catch {
        return { kind: abort.signal.aborted ? 'cancelled' : 'context_unavailable' }
      } finally {
        if (active === turn) active = null
      }
    },
    cancel(owner, requestId) {
      if (!active || active.owner !== owner || active.requestId !== requestId) return false
      active.abort.abort()
      return true
    },
    cancelOwner(owner) {
      if (active?.owner === owner) active.abort.abort()
    }
  }
}
