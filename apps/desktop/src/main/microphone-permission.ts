/** Main-process-only authority seams. No renderer API, capture engine, or live microphone grant. */
const CAPABILITY_MS = 5_000
type Owner = { webContents: object; frame: object; documentUrl: string }
type Target = {
  webContents: object | null
  frame: object | null
  url: string
  mainFrame: boolean
  foreground: boolean
}
type Turn = { turnId: string; privacyGeneration: number }
type Start = Target & Turn & { ownerStarted: boolean; runtimeReady: boolean }
type Request = Target & Turn & { permission: string; mediaTypes?: readonly string[] }
type Grant = Turn & { url: string; started: number; expires: number }
function parsed(value: string): URL | null {
  try {
    const url = new URL(value)
    return ['http:', 'https:', 'file:'].includes(url.protocol) && !url.username && !url.password
      ? url
      : null
  } catch {
    return null
  }
}
/** Exact canonical document URL, including path/query; only the app hash route can differ. */
export function sameAppDocument(requested: string, expected: string): boolean {
  const url = parsed(requested),
    app = parsed(expected)
  if (!url || !app) return false
  url.hash = ''
  app.hash = ''
  return url.href === app.href
}
export function exactOwner(target: Target, owner: Owner): boolean {
  return (
    target.webContents === owner.webContents &&
    target.frame === owner.frame &&
    target.mainFrame === true &&
    target.foreground === true &&
    sameAppDocument(target.url, owner.documentUrl)
  )
}
function validTurn(turn: Turn): boolean {
  return (
    typeof turn.turnId === 'string' &&
    /^[a-zA-Z0-9:_-]{1,128}$/.test(turn.turnId) &&
    Number.isSafeInteger(turn.privacyGeneration) &&
    turn.privacyGeneration >= 0
  )
}

/** Non-microphone policy installed today: explicit clipboard writes and the app's own full screen only. */
export function existingPermissionAllowed(
  permission: string,
  target: Target,
  owner: Owner | null
): boolean {
  const allowed = permission === 'clipboard-sanitized-write' || permission === 'fullscreen'
  return allowed && !!owner && exactOwner(target, owner)
}

/**
 * Future local ASR integration: owner-confirmed main-process start grants at most one audio-only
 * request for the exact current interview turn. This seam is not wired to Electron capture.
 * Electron check/request ordering and native track teardown must be independently proven before use.
 */
export function createMicrophonePermissionGate(
  owner: Owner,
  now: () => number
): {
  start: (request: Start) => boolean
  decide: (request: Request, mode: 'check' | 'request') => boolean
  revoke: () => void
} {
  let grant: Grant | null = null
  function revoke(): void {
    grant = null
  }
  function start(request: Start): boolean {
    // Starting a new turn or replacing a capture invalidates the old capability even on refusal.
    revoke()
    const url = parsed(request.url),
      started = now()
    if (
      !exactOwner(request, owner) ||
      url?.hash !== '#/interview' ||
      request.ownerStarted !== true ||
      request.runtimeReady !== true ||
      !validTurn(request) ||
      !Number.isFinite(started) ||
      started < 0
    )
      return false
    grant = {
      turnId: request.turnId,
      privacyGeneration: request.privacyGeneration,
      url: url.href,
      started,
      expires: started + CAPABILITY_MS
    }
    return true
  }
  function decide(request: Request, mode: 'check' | 'request'): boolean {
    const time = now(),
      live = grant
    if (!live) return false
    if (!Number.isFinite(time) || time < live.started || time >= live.expires) {
      revoke()
      return false
    }
    if (
      (mode !== 'check' && mode !== 'request') ||
      !exactOwner(request, owner) ||
      parsed(request.url)?.href !== live.url ||
      request.turnId !== live.turnId ||
      request.privacyGeneration !== live.privacyGeneration ||
      request.permission !== 'media' ||
      request.mediaTypes?.length !== 1 ||
      request.mediaTypes[0] !== 'audio'
    ) {
      // Revoking on unexpected requests prevents accidentally carrying an old grant across a turn,
      // foreground, navigation or privacy change and is safer than accepting another attempt.
      revoke()
      return false
    }
    if (mode === 'request') revoke()
    return true
  }
  return { start, decide, revoke }
}
