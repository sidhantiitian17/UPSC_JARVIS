/**
 * ACP v1 text-only transport. No process launch or credential handling occurs here.
 * The host must provide a verified isolated worker and an absolute disposable workspace.
 * Protocol permission denial is NOT an OS sandbox for an autonomous external agent.
 */
import { performance } from 'node:perf_hooks'

export interface AcpByteTransport {
  read(): Promise<Uint8Array | null>
  write(frame: Uint8Array): Promise<void>
  /** Stops the worker and settles pending I/O. Must be nonblocking. */
  close(): void
}

const COUNTS = [
  'ended_sessions',
  'source_checked_gate_passes',
  'review_ratings',
  'scored_pyq_attempts',
  'mains_submissions'
] as const
type StudyFacts = Record<(typeof COUNTS)[number], number> & { plan_committed: boolean }

export type ApprovedStudyTurn = {
  question: string
  facts: StudyFacts
  approved: boolean
  workspace: string
  timeoutMs?: number
  signal?: AbortSignal
}
type FailureCode =
  | 'consent_required'
  | 'invalid_input'
  | 'auth_required'
  | 'protocol_error'
  | 'policy_denied'
  | 'limit'
  | 'timeout'
  | 'cancelled'
  | 'incomplete'
  | 'unavailable'

export class AcpFailure extends Error {
  readonly code: FailureCode
  constructor(code: FailureCode) {
    super(`ACP study turn: ${code}`)
    this.name = 'AcpFailure'
    this.code = code
  }
}
type Obj = Record<string, unknown>
const MAX_FRAME = 64 * 1024
const MAX_WIRE = 512 * 1024
const MAX_MESSAGES = 256
const MAX_TEXT = 16 * 1024
const encode = new TextEncoder()
const decode = new TextDecoder('utf-8', { fatal: true })

function obj(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AcpFailure('protocol_error')
  return value as Obj
}
function requireInput(input: ApprovedStudyTurn): StudyFacts {
  if (input.approved !== true) throw new AcpFailure('consent_required')
  if (
    typeof input.question !== 'string' ||
    !input.question.trim() ||
    encode.encode(input.question).length > 1024 ||
    input.question.includes('\0') ||
    typeof input.workspace !== 'string' ||
    !/^[A-Za-z]:\\[^\\]+(?:\\[^\\]+)*$/.test(input.workspace) ||
    input.workspace
      .slice(3)
      .split('\\')
      .some(
        (part) =>
          part === '.' ||
          part === '..' ||
          /[<>:"/|?*]/.test(part) ||
          /[. ]$/.test(part) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
      ) ||
    [...input.workspace].some((c) => c.charCodeAt(0) < 32) ||
    typeof input.facts !== 'object' ||
    !input.facts ||
    Object.keys(input.facts).length !== 6 ||
    typeof input.facts.plan_committed !== 'boolean'
  )
    throw new AcpFailure('invalid_input')
  const facts = { plan_committed: input.facts.plan_committed } as StudyFacts
  for (const key of COUNTS) {
    const value = input.facts[key]
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000)
      throw new AcpFailure('invalid_input')
    facts[key] = value
  }
  return facts
}

function frame(data: Obj): Uint8Array {
  const bytes = encode.encode(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  if (bytes.length > MAX_FRAME) throw new AcpFailure('limit')
  return bytes
}

/** Absolute operation deadline with cancellation, no hanging await on unresponsive child. */
async function bounded<T>(
  operation: () => Promise<T>,
  end: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) throw new AcpFailure('cancelled')
  const remaining = end - performance.now()
  if (remaining <= 0) throw new AcpFailure('timeout')
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AcpFailure('timeout')), remaining)
    abort = () => reject(new AcpFailure('cancelled'))
    signal?.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([Promise.resolve().then(operation), stopped])
  } finally {
    if (timer) clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
  }
}

/** Fresh child/turn; no history, tool authority, login, restart, fallback or egress queue. */
export async function runStudyTurn(
  openTransport: () => AcpByteTransport,
  input: ApprovedStudyTurn
): Promise<{ text: string }> {
  const facts = requireInput(input)
  const timeout = input.timeoutMs ?? 30_000
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 60_000)
    throw new AcpFailure('invalid_input')
  if (input.signal?.aborted) throw new AcpFailure('cancelled')
  let transport: AcpByteTransport
  try {
    transport = openTransport()
  } catch {
    throw new AcpFailure('unavailable')
  }
  const end = performance.now() + timeout
  let buffered = new Uint8Array(0)
  let incoming = 0
  let messages = 0
  let sessionId: string | null = null
  let output = ''
  let promptActive = false
  let completed = false
  let cleanupFailed = false
  const send = (message: Obj): Promise<void> =>
    bounded(() => transport.write(frame(message)), end, input.signal)

  async function readMessage(): Promise<Obj> {
    while (true) {
      if (++messages > MAX_MESSAGES) throw new AcpFailure('limit')
      const newline = buffered.indexOf(10)
      if (newline >= 0) {
        if (newline === 0 || newline > MAX_FRAME) throw new AcpFailure('limit')
        const line = buffered.subarray(0, newline)
        buffered = buffered.slice(newline + 1)
        try {
          const data = obj(JSON.parse(decode.decode(line)))
          if (data.jsonrpc !== '2.0') throw new AcpFailure('protocol_error')
          return data
        } catch {
          throw new AcpFailure('protocol_error')
        }
      }
      if (buffered.length > MAX_FRAME) throw new AcpFailure('limit')
      const chunk = await bounded(() => transport.read(), end, input.signal)
      if (!chunk) throw new AcpFailure('protocol_error')
      incoming += chunk.byteLength
      if (incoming > MAX_WIRE || chunk.byteLength === 0) throw new AcpFailure('limit')
      const merged = new Uint8Array(buffered.length + chunk.byteLength)
      merged.set(buffered)
      merged.set(chunk, buffered.length)
      buffered = merged
    }
  }

  async function rejectRequest(message: Obj): Promise<never> {
    const id = message.id
    if (
      !(typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id))) ||
      'result' in message ||
      'error' in message
    )
      throw new AcpFailure('protocol_error')
    if (message.method === 'session/request_permission') {
      // Cancel this turn rather than interpreting any agent-controlled allow options.
      await send({ id, result: { outcome: { outcome: 'cancelled' } } })
    } else {
      await send({ id, error: { code: -32601, message: 'Unsupported client operation' } })
    }
    throw new AcpFailure('policy_denied')
  }

  function notification(message: Obj): void {
    if (message.method !== 'session/update') throw new AcpFailure('protocol_error')
    const params = obj(message.params)
    const update = obj(params.update)
    if (
      typeof params.sessionId !== 'string' ||
      (sessionId !== null && params.sessionId !== sessionId)
    )
      throw new AcpFailure('protocol_error')
    const kind = update.sessionUpdate
    // Metadata/agent thought is neither displayed nor persisted. Tool execution aborts.
    if (kind === 'tool_call' || kind === 'tool_call_update' || kind === 'subagent_update')
      throw new AcpFailure('policy_denied')
    if (kind === 'agent_message_chunk') {
      if (!promptActive || !sessionId) throw new AcpFailure('protocol_error')
      const content = obj(update.content)
      if (content.type !== 'text' || typeof content.text !== 'string')
        throw new AcpFailure('policy_denied')
      if (encode.encode(output).length + encode.encode(content.text).length > MAX_TEXT)
        throw new AcpFailure('limit')
      output += content.text
    } else if (
      ![
        'agent_thought_chunk',
        'user_message_chunk',
        'available_commands_update',
        'current_mode_update',
        'config_option_update',
        'session_info_update',
        'usage_update',
        'plan'
      ].includes(String(kind))
    ) {
      throw new AcpFailure('protocol_error')
    }
  }

  async function request(id: number, method: string, params: Obj): Promise<Obj> {
    await send({ id, method, params })
    while (true) {
      const message = await readMessage()
      if ('method' in message) {
        if (typeof message.method !== 'string') throw new AcpFailure('protocol_error')
        if ('id' in message) await rejectRequest(message)
        if ('result' in message || 'error' in message) throw new AcpFailure('protocol_error')
        notification(message)
        continue
      }
      if (message.id !== id || 'error' in message === 'result' in message)
        throw new AcpFailure('protocol_error')
      if ('error' in message) {
        if (obj(message.error).code === -32000) throw new AcpFailure('auth_required')
        throw new AcpFailure('unavailable')
      }
      return obj(message.result)
    }
  }

  try {
    const initialized = await request(1, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'upsc-jarvis', version: '0.1.0' }
    })
    if (initialized.protocolVersion !== 1) throw new AcpFailure('protocol_error')
    const capabilities = initialized.agentCapabilities ? obj(initialized.agentCapabilities) : {}
    const closeCapability = capabilities.sessionCapabilities
      ? obj(capabilities.sessionCapabilities).close
      : undefined
    const mayCloseSession =
      closeCapability === true ||
      (typeof closeCapability === 'object' &&
        closeCapability !== null &&
        !Array.isArray(closeCapability))
    const setup = await request(2, 'session/new', { cwd: input.workspace, mcpServers: [] })
    if (typeof setup.sessionId !== 'string' || !setup.sessionId || setup.sessionId.length > 256)
      throw new AcpFailure('protocol_error')
    sessionId = setup.sessionId
    promptActive = true
    const reply = await request(3, 'session/prompt', {
      sessionId,
      prompt: [
        {
          type: 'text',
          text: JSON.stringify({
            instruction:
              'Give a concise UPSC study suggestion as text. Do not use tools or take any action.',
            question: input.question,
            study_facts: facts
          })
        }
      ]
    })
    promptActive = false
    if (reply.stopReason !== 'end_turn' || !output.trim()) throw new AcpFailure('incomplete')
    if (mayCloseSession) await request(4, 'session/close', { sessionId })
    completed = true
  } catch (error) {
    throw error instanceof AcpFailure ? error : new AcpFailure('unavailable')
  } finally {
    if (sessionId && !completed) {
      // Best-effort protocol cancellation, bounded even after a timeout/AbortSignal.
      try {
        await bounded(
          () => transport.write(frame({ method: 'session/cancel', params: { sessionId } })),
          performance.now() + 100
        )
      } catch {
        /* process teardown still required */
      }
    }
    try {
      transport.close()
    } catch {
      // A failed teardown cannot turn a successful reply into a success claim.
      cleanupFailed = true
    }
  }
  if (cleanupFailed) throw new AcpFailure('unavailable')
  return { text: output }
}
