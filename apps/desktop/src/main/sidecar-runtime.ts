import { spawn, spawnSync } from 'child_process'
import { randomBytes } from 'crypto'
import { killProcessTree } from './process-tree'
import { verifySidecarHandshake, type SidecarDeps } from './sidecar'

const PORT_LINE = /^JARVIS_SIDECAR_PORT=(\d{1,5})$/
const MAX_UNANNOUNCED_BYTES = 65536

/** Real implementations of the sidecar launcher's dependencies (thin glue, covered by `pnpm e2e`). */
export function realSidecarDeps(): SidecarDeps {
  return {
    spawn: (cmd, args, opts) => {
      const child = spawn(cmd, args, {
        env: { ...process.env, ...opts.env },
        cwd: opts.cwd,
        // stdout is a pipe only this process reads: the sidecar binds port 0
        // itself and announces the chosen port there (audit M3). The pipe
        // stays drained for the child's whole life so it can never block.
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
        detached: process.platform !== 'win32' // own process group so the whole tree can be stopped
      })
      // Without a listener a failed launch (ENOENT) would be an uncaught exception in the main process.
      let launchFailure: Error | undefined
      let onLaunchFailure: ((error: Error) => void) | undefined
      child.on('error', (error) => {
        launchFailure = error
        onLaunchFailure?.(error)
      })
      const announcedPort = new Promise<number>((resolve, reject) => {
        let settled = false
        let buffered = ''
        const settle = (fn: () => void): void => {
          if (settled) return
          settled = true
          fn()
        }
        child.stdout?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
          if (settled) return // keep draining, discard
          buffered += chunk
          const lines = buffered.split('\n')
          buffered = lines.pop() ?? ''
          for (const line of lines) {
            const match = PORT_LINE.exec(line.trim())
            if (match) {
              settle(() => resolve(Number(match[1])))
              return
            }
          }
          if (buffered.length > MAX_UNANNOUNCED_BYTES)
            settle(() => reject(new Error('sidecar output exceeded the announcement limit')))
        })
        child.stdout?.on('end', () =>
          settle(() => reject(new Error('sidecar closed stdout without announcing its port')))
        )
        child.on('error', (error) => settle(() => reject(error)))
      })
      // startSidecar observes this promise; the catch only prevents an
      // unhandled rejection if the launch fails before it is read.
      announcedPort.catch(() => undefined)
      return {
        once: (event, cb) => {
          child.once(event, cb)
        },
        onError: (cb) => {
          onLaunchFailure = cb
          if (launchFailure) cb(launchFailure)
        },
        announcedPort,
        kill: () =>
          killProcessTree(child.pid, process.platform, {
            kill: (pid, sig) => process.kill(pid, sig),
            run: (c, a) => {
              spawnSync(c, a, { stdio: 'ignore', windowsHide: true })
            }
          })
      }
    },
    makeToken: () => randomBytes(32).toString('hex'),
    verifyHandshake: (baseUrl, token) => verifySidecarHandshake(baseUrl, token),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now()
  }
}
