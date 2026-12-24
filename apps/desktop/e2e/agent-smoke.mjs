/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Real window and sidecar, AI off: plan, undo, confirm card and stop on the Agent screen. Build first.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-agent-smoke-'))
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    root,
    `--user-data-dir=${userData}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60_000)
  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  await win.getByText('Ready with fixed rules, no AI.').waitFor()
  const box = win.getByLabel('Message to the agent')
  const ask = async (text) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await ask('plan 4 hours')
  const undo = win.getByRole('button', { name: /^Undo: Committed today/ })
  await undo.waitFor()
  if (process.argv[2]) await win.screenshot({ path: process.argv[2] })
  await undo.click()
  await win.getByText("Today's plan removed").first().waitFor()
  console.log('PASS plan is committed, logged and undone')

  // A confirm step asked for through the app's own bridge still waits for the card.
  const asked = await win.evaluate(() =>
    window.jarvis.api({
      method: 'POST',
      path: '/agent/run',
      body: { action: 'data.delete', args: { category: 'focus' } }
    })
  )
  assert.equal(asked.body.steps[0].status, 'waiting')
  await ask('status')
  await win.getByRole('button', { name: 'Yes, delete private data' }).click()
  await win.getByText('Deleted the focus category').first().waitFor()
  console.log('PASS deletion waits for the card and runs after the tap')

  await win.getByRole('button', { name: 'Stop agent' }).click()
  await win.getByText('Stopped. Nothing runs until you start it.').waitFor()
  assert.equal(await box.isDisabled(), true)
  await win.getByRole('button', { name: 'Start agent' }).click()
  await ask('open mains')
  await win.waitForFunction(() => location.hash === '#/mains')
  console.log('PASS stop blocks the agent, start lets it open a screen')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
