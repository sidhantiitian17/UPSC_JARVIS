/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Real window and sidecar with a stand-in for Claude Code: connect, choose, agree, act and undo.
// Nothing is sent anywhere. Linux only; build first.
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = mkdtempSync(path.join(tmpdir(), 'jarvis-own-plans-smoke-'))
const userData = path.join(base, 'profile')
const programs = path.join(base, 'programs')
mkdirSync(userData)
mkdirSync(programs)
const reply = {
  reply: 'Your focus timer is now 35 minutes.',
  actions: [{ name: 'settings.update', args: { focus_minutes: 35 } }]
}
writeFileSync(
  path.join(programs, 'plan.json'),
  JSON.stringify({ replies: [JSON.stringify(reply)] })
)
const fake = path.resolve(root, '../sidecar/tests/fake_plan_cli.py')
const claude = path.join(programs, 'claude')
writeFileSync(claude, `#!/bin/sh\nexec python3 "${fake}" claude "${programs}" "$@"\n`)
chmodSync(claude, 0o755)

const start = () =>
  electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [root, `--user-data-dir=${userData}`, '--no-sandbox'],
    cwd: root
  })
const ready = async (app) => {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60_000)
  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  await win.getByLabel('Message to the agent').waitFor()
  return win
}

let app = await start()
try {
  let win = await ready(app)
  const picker = win.getByLabel('AI for this chat')
  assert.equal(await picker.locator('option', { hasText: 'my plan' }).count(), 0)
  await app.close()
  console.log('PASS plans are hidden until this computer switches them on')

  writeFileSync(path.join(userData, 'own-plans.txt'), '')
  app = await start()
  win = await ready(app)
  await win.getByRole('link', { name: 'AI and chat settings' }).click()
  const card = win.getByRole('listitem', { name: 'Claude' })
  await card.getByLabel('Program').fill(claude)
  await card.getByRole('button', { name: 'Connect Claude' }).click()
  await card.getByText('Signed in, Claude Code 9.8.7').waitFor()
  if (process.argv[2]) await win.screenshot({ path: process.argv[2] })
  console.log('PASS the chosen program is connected')

  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  await win.getByLabel('AI for this chat').selectOption('claude')
  await win.getByText('Anthropic, through Claude Code on this PC').first().waitFor()
  await win.getByRole('button', { name: 'I agree, use this AI' }).click()
  const box = win.getByLabel('Message to the agent')
  await box.fill('make my focus time 35 minutes')
  await box.press('Enter')
  await win.getByText('Your focus timer is now 35 minutes.').first().waitFor()
  await win.getByText('Answered by Claude, your plan').waitFor()
  if (process.argv[3]) await win.screenshot({ path: process.argv[3] })
  await win.getByRole('button', { name: /^Undo/ }).first().click()
  const asked = readFileSync(path.join(programs, 'asked.jsonl'), 'utf8').trim().split('\n')
  assert.equal(asked.length, 1)
  assert.ok(JSON.parse(asked[0]).stdin.includes('make my focus time 35 minutes'))
  console.log('PASS the plan answers, the app acts, and the step can be undone')
} finally {
  await app.close().catch(() => undefined)
  rmSync(base, { recursive: true, force: true })
}
