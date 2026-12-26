import { SCREENS, type ScreenId } from '@jarvis/shared'
import type { Capability, FrameSlot } from './mod-packages'

/** What the app can do for a mod. Each entry returns a small copied object, never app internals. */
export type ModServices = {
  today: () => Promise<unknown>
  plan: () => Promise<unknown>
  progress: () => Promise<unknown>
  timer: () => unknown
  navigate: (screen: ScreenId) => boolean
  toast: (text: string) => void
  storageGet: (key: string) => Promise<unknown>
  storageSet: (key: string, value: unknown) => Promise<void>
}

type Options = {
  id: string
  version: string
  slot: FrameSlot
  granted: readonly Capability[]
  theme: () => Record<string, string>
  services: ModServices
  post: (message: Record<string, unknown>) => void
  onReady: () => void
  /** The mod reported a problem but may still be working. */
  onError: (message: string) => void
  /** The frame must be taken down. */
  onFatal: (message: string) => void
  now?: () => number
}

const WINDOW_MS = 10_000
const MAX_CALLS = 60
const MAX_MESSAGES = 500
const MISSED_PINGS = 3
const MAX_VALUE = 64 * 1024

class Refused extends Error {
  constructor(
    public code: 'denied' | 'invalid' | 'limited' | 'unavailable',
    message: string
  ) {
    super(message)
  }
}

type Method = {
  needs: Capability
  /** Extra limit per minute for calls the owner would notice. */
  perMinute?: number
  run: (services: ModServices, params: Record<string, unknown>) => unknown
}

/** A lone surrogate cannot be sent to the sidecar as UTF-8 JSON. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

function text(value: unknown, max: number, label: string): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    LONE_SURROGATE.test(value)
  )
    throw new Refused('invalid', `${label} must be text of 1 to ${max} characters.`)
  return value
}

const MAX_DEPTH = 100

/**
 * Whether a value can be saved and served back: no lone surrogates, no
 * NaN/Infinity (JSON would turn them into null and delete the key), and
 * nesting the sidecar reply can hold. Iterative, so deep values are safe.
 */
function servable(value: unknown): boolean {
  const stack: [unknown, number][] = [[value, 0]]
  while (stack.length) {
    const [item, depth] = stack.pop()!
    if (depth > MAX_DEPTH) return false
    if (typeof item === 'string') {
      if (LONE_SURROGATE.test(item)) return false
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item)) return false
    } else if (Array.isArray(item)) {
      for (const child of item) stack.push([child, depth + 1])
    } else if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (LONE_SURROGATE.test(key)) return false
        stack.push([child, depth + 1])
      }
    }
  }
  return true
}

const METHODS: Record<string, Method> = {
  'study.today': { needs: 'study.today', run: (s) => s.today() },
  'study.plan': { needs: 'study.plan', run: (s) => s.plan() },
  'study.progress': { needs: 'study.progress', run: (s) => s.progress() },
  'timer.read': { needs: 'timer.read', run: (s) => s.timer() },
  navigate: {
    needs: 'navigate',
    perMinute: 10,
    run: (s, { screen }) => {
      if (typeof screen !== 'string' || !(SCREENS as readonly string[]).includes(screen))
        throw new Refused('invalid', `Unknown screen. Use one of: ${SCREENS.join(', ')}.`)
      if (!s.navigate(screen as ScreenId))
        throw new Refused('unavailable', 'The app cannot change screens right now.')
      return null
    }
  },
  toast: {
    needs: 'toast',
    perMinute: 6,
    run: (s, params) => {
      s.toast(text(params.text, 200, 'The message'))
      return null
    }
  },
  'storage.get': {
    needs: 'storage',
    run: (s, { key }) => s.storageGet(text(key, 64, 'The key'))
  },
  'storage.set': {
    needs: 'storage',
    run: async (s, { key, value }) => {
      const name = text(key, 64, 'The key')
      let json: string | undefined
      try {
        json = JSON.stringify(value)
      } catch {
        /* cyclic or otherwise not JSON */
      }
      if (json === undefined || json.length > MAX_VALUE || !servable(value))
        throw new Refused('invalid', 'The value must be plain JSON of at most 64 KB.')
      await s.storageSet(name, JSON.parse(json))
      return null
    }
  }
}

/** One per frame. Everything a frame sends is untrusted; unknown messages are ignored. */
export class ModBridge {
  private closed = false
  private started = false
  private missed = 0
  private messages: number[] = []
  private calls: number[] = []
  private limited = new Map<string, number[]>()

  constructor(private readonly options: Options) {}

  private send(message: Record<string, unknown>): void {
    if (!this.closed) this.options.post({ jarvisHost: 1, ...message })
  }

  private allow(times: number[], max: number, span: number): boolean {
    const now = (this.options.now ?? Date.now)()
    while (times.length && times[0] <= now - span) times.shift()
    if (times.length >= max) return false
    times.push(now)
    return true
  }

  private fatal(message: string): void {
    if (this.closed) return
    this.closed = true
    this.options.onFatal(message)
  }

  close(): void {
    this.closed = true
  }

  get isReady(): boolean {
    return this.started
  }

  /** Returns false when the mod stopped answering. */
  ping(): boolean {
    if (this.closed) return true
    if (this.missed >= MISSED_PINGS) {
      this.fatal('The mod stopped responding.')
      return false
    }
    this.missed += 1
    this.send({ type: 'ping' })
    return true
  }

  event(name: 'command' | 'storage' | 'theme', detail: unknown): void {
    this.send({ type: 'event', name, detail })
  }

  handle(data: unknown): void {
    if (this.closed) return
    if (!this.allow(this.messages, MAX_MESSAGES, WINDOW_MS)) {
      this.fatal('The mod sent too many messages and was stopped.')
      return
    }
    if (!data || typeof data !== 'object' || (data as { jarvisMod?: unknown }).jarvisMod !== 1)
      return
    const message = data as Record<string, unknown>
    switch (message.type) {
      case 'hello': {
        const { id, version, slot, granted, theme } = this.options
        this.send({ type: 'init', id, version, slot, capabilities: [...granted], theme: theme() })
        return
      }
      case 'ready':
        if (!this.started) {
          this.started = true
          this.options.onReady()
        }
        return
      case 'pong':
        this.missed = 0
        return
      case 'error': {
        const reason =
          typeof message.message === 'string' && message.message
            ? // Slicing can split a surrogate pair; a lone surrogate cannot be
              // reported to the sidecar as UTF-8 JSON.
              message.message
                .slice(0, 500)
                .replace(
                  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
                  '�'
                )
            : 'The mod reported an unknown error.'
        // A mod that fails before it is ready has nothing useful on screen.
        if (message.fatal === true || !this.started) this.fatal(reason)
        else this.options.onError(reason)
        return
      }
      case 'call':
        void this.call(message)
    }
  }

  private async call(message: Record<string, unknown>): Promise<void> {
    const { id, method, params } = message
    if (!Number.isSafeInteger(id)) return
    try {
      if (!this.allow(this.calls, MAX_CALLS, WINDOW_MS))
        throw new Refused('limited', 'Too many requests. Wait a few seconds.')
      const known =
        typeof method === 'string' && Object.hasOwn(METHODS, method) ? METHODS[method] : undefined
      if (!known) throw new Refused('invalid', 'Unknown request.')
      if (!this.options.granted.includes(known.needs))
        throw new Refused('denied', `Permission "${known.needs}" was not given.`)
      if (known.perMinute) {
        const times = this.limited.get(method as string) ?? []
        this.limited.set(method as string, times)
        if (!this.allow(times, known.perMinute, 60_000))
          throw new Refused('limited', `At most ${known.perMinute} of these a minute.`)
      }
      const input = params && typeof params === 'object' ? (params as Record<string, unknown>) : {}
      const value = await known.run(this.options.services, input)
      this.send({ type: 'result', id, ok: true, value: value ?? null })
    } catch (error) {
      const refused = error instanceof Refused
      this.send({
        type: 'result',
        id,
        ok: false,
        code: refused ? error.code : 'unavailable',
        // App errors can hold paths or server text; a mod only learns that it did not work.
        error: refused ? error.message : 'The app could not answer this request.'
      })
    }
  }
}
