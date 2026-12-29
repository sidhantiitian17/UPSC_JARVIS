/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Real-window smoke proof for the global background progress strip.
// Build first, then Linux: xvfb-run -a node e2e/background-progress-smoke.mjs
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-bg-progress-smoke-'))
const require = createRequire(import.meta.url)

function fail(msg) {
  console.error(`FAIL  ${msg}`)
  process.exitCode = 1
}

function ok(msg) {
  console.log(`PASS  ${msg}`)
}

function check(cond, msg) {
  if (cond) ok(msg)
  else fail(msg)
}

const app = await electron.launch({
  executablePath: require('electron'),
  args: [
    root,
    `--user-data-dir=${userData}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root,
  timeout: 30_000
})

try {
  const page = await app.firstWindow()
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Today', exact: true })
    .waitFor({ timeout: 20_000 })

  const region = page.getByRole('region', { name: 'Background tasks' })
  check((await region.count()) === 0, 'strip is hidden when no tasks are running')

  // 1. Fake OpenCode mod build (unknown total; limit 80 must NEVER render as 10% or 20%).
  const startedAt = Date.now() - 5000
  await page.evaluate((ts) => {
    window.dispatchEvent(
      new CustomEvent('jarvis:background-progress', {
        detail: {
          id: 'smoke-mod-1',
          kind: 'mod-build',
          title: 'Smoke Focus Mod',
          state: 'running',
          startedAt: ts,
          updatedAt: Date.now(),
          current: 8,
          total: null,
          limit: 80,
          unit: 'steps',
          phase: 'Writing widget',
          closeBehavior: 'stops',
          cancelable: false
        }
      })
    )
  }, startedAt)

  await region.waitFor({ state: 'visible', timeout: 5000 })
  const text1 = (await region.textContent()) ?? ''
  check(text1.includes('Smoke Focus Mod'), 'mod build title shown in strip')
  check(text1.includes('Step 8 · Writing widget'), 'honest step count + phase shown')
  check(!text1.includes('10%'), 'step limit 80 is not displayed as 10%')
  check(text1.includes('Keep laptop on and the app open.'), 'keep-open guidance shown')
  check(text1.includes('Closing the app stops this task.'), 'honest close behavior shown')

  // 2. Navigate to another screen and confirm the strip stays visible and updates.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Settings', exact: true })
    .click()
  await page.waitForURL(/#\/settings/)
  check(await region.isVisible(), 'strip remains visible after switching to Settings')

  await page.evaluate((ts) => {
    window.dispatchEvent(
      new CustomEvent('jarvis:background-progress', {
        detail: {
          id: 'smoke-mod-1',
          kind: 'mod-build',
          title: 'Smoke Focus Mod',
          state: 'running',
          startedAt: ts,
          updatedAt: Date.now(),
          current: 16,
          total: null,
          limit: 80,
          unit: 'steps',
          phase: 'Finishing widget',
          closeBehavior: 'stops',
          cancelable: false
        }
      })
    )
  }, startedAt)

  await page.waitForFunction(
    () => document.body.textContent?.includes('Step 16 · Finishing widget') ?? false,
    undefined,
    { timeout: 5000 }
  )
  check(!((await region.textContent()) ?? '').includes('20%'), 'step 16 is not displayed as 20%')

  // 3. Complete the mod build and verify close guard is armed only while active.
  const preventedWhileRunning = await page.evaluate(() => {
    const evt = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(evt)
    return evt.defaultPrevented
  })
  check(preventedWhileRunning, 'beforeunload triggers close guard while a task is running')

  await page.evaluate((ts) => {
    window.dispatchEvent(
      new CustomEvent('jarvis:background-progress', {
        detail: {
          id: 'smoke-mod-1',
          kind: 'mod-build',
          title: 'Smoke Focus Mod',
          state: 'completed',
          startedAt: ts,
          updatedAt: Date.now(),
          current: 16,
          total: null,
          limit: 80,
          unit: 'steps',
          closeBehavior: 'stops'
        }
      })
    )
  }, startedAt)

  await page.waitForFunction(
    () => document.body.textContent?.includes('Completed') ?? false,
    undefined,
    { timeout: 5000 }
  )
  const preventedAfterDone = await page.evaluate(() => {
    const evt = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(evt)
    return evt.defaultPrevented
  })
  check(!preventedAfterDone, 'beforeunload does NOT block closing after task completes')

  await page.getByRole('button', { name: 'Dismiss Smoke Focus Mod' }).click()
  await region.waitFor({ state: 'hidden', timeout: 5000 })
  ok('strip hides cleanly after dismissing completed task')

  // 4. Fake PDF download with known total (1 of 2 files = 50%), then failure + dismiss.
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('jarvis:background-progress', {
        detail: {
          id: 'smoke-pdf-1',
          kind: 'official-download',
          title: 'Downloading keec101.pdf',
          state: 'running',
          startedAt: Date.now() - 2000,
          updatedAt: Date.now(),
          current: 1,
          total: 2,
          unit: 'files',
          closeBehavior: 'stops'
        }
      })
    )
  })
  await region.waitFor({ state: 'visible', timeout: 5000 })
  const bar = page.getByRole('progressbar', { name: 'Downloading keec101.pdf' })
  check((await bar.getAttribute('aria-valuenow')) === '50', 'known total reports exact 50%')

  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('jarvis:background-progress', {
        detail: {
          id: 'smoke-pdf-1',
          kind: 'official-download',
          title: 'Downloading keec101.pdf',
          state: 'failed',
          startedAt: Date.now() - 4000,
          updatedAt: Date.now(),
          current: 1,
          total: 2,
          unit: 'files',
          closeBehavior: 'stops',
          error: 'Network dropped'
        }
      })
    )
  })
  await page.waitForFunction(
    () => document.body.textContent?.includes('Network dropped') ?? false,
    undefined,
    { timeout: 5000 }
  )
  ok('failed state displays error message cleanly')
  await page.getByRole('button', { name: 'Dismiss Downloading keec101.pdf' }).click()
  await region.waitFor({ state: 'hidden', timeout: 5000 })
  ok('failed task dismissed cleanly')
} catch (err) {
  fail(err instanceof Error ? err.message : String(err))
} finally {
  const closed = await Promise.race([
    app
      .close()
      .then(() => true)
      .catch(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 5000))
  ])
  if (!closed) {
    app.process()?.kill('SIGKILL')
  }
  rmSync(userData, { recursive: true, force: true })
}
