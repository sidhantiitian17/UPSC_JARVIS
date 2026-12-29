import { SidecarLaunchError, type RunningSidecar } from './sidecar'

export type SupervisorOptions = {
  start: () => Promise<RunningSidecar>
  onReady: (sidecar: RunningSidecar) => Promise<void>
  /** no message while a restart is under way; a message once the engine is given up on */
  onDown: (message?: string) => void
  log?: (line: string) => void
  maxRestarts?: number
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Keeps the local engine running: retries a transient startup failure, restarts it after an
 * unexpected exit, and stops trying after `maxRestarts` so a broken install cannot loop.
 */
export function superviseSidecar({
  start,
  onReady,
  onDown,
  log = (line) => console.error(line),
  maxRestarts = 2
}: SupervisorOptions): { stop: () => void } {
  let stopped = false
  let restarts = 0
  let current: RunningSidecar | null = null

  const retryOrGiveUp = (message: string): void => {
    log(`[sidecar] ${message}`)
    if (restarts >= maxRestarts) {
      onDown(message)
      return
    }
    restarts += 1
    onDown(undefined)
    void launch()
  }

  const launch = async (): Promise<void> => {
    let running: RunningSidecar
    try {
      running = await start()
    } catch (e) {
      if (stopped) return
      if (e instanceof SidecarLaunchError) {
        log(`[sidecar] ${e.message}`)
        onDown(e.message)
      } else retryOrGiveUp(messageOf(e))
      return
    }
    if (stopped) {
      running.stop()
      return
    }
    current = running
    // Watch for exit before onReady runs, not after: if the child dies while
    // secrets are being pushed or the proxy is being exposed, a stale listener
    // may take its port, so this launch must never be left marked ready.
    let exitCode: number | null | undefined
    let ready = false
    running.onExit((code) => {
      exitCode = code
      if (stopped || current !== running || !ready) return
      current = null
      retryOrGiveUp(`the local engine stopped unexpectedly (exit code ${code})`)
    })
    try {
      await onReady(running)
    } catch (e) {
      // The engine is up but unusable: stop it, or it keeps the database and
      // port while the app reports it down and never watches it again.
      if (current === running) current = null
      try {
        running.stop()
      } catch {
        /* already gone */
      }
      if (exitCode !== undefined && !stopped) {
        // onReady failed because the child died (for example its identity
        // could no longer be proved): that is a crash, so restart it.
        retryOrGiveUp(`the local engine stopped unexpectedly (exit code ${exitCode})`)
        return
      }
      log(`[sidecar] ${messageOf(e)}`)
      onDown(messageOf(e))
      return
    }
    if (stopped) {
      running.stop()
      return
    }
    if (exitCode !== undefined) {
      if (current === running) current = null
      retryOrGiveUp(`the local engine stopped unexpectedly (exit code ${exitCode})`)
      return
    }
    ready = true
  }

  void launch()
  return {
    stop: () => {
      stopped = true
      current?.stop()
    }
  }
}
