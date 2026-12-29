/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Real window and sidecar with a stand-in for Claude Code: connect, choose, agree, act and undo;
// then a second account that writes a mod, and its removal.
// Nothing is sent anywhere. Linux only; build first.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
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
const mod = {
  'mod.json': {
    format: 1,
    id: 'due-clock',
    name: 'Due clock',
    version: '1.0.0',
    description: 'Shows how many cards are due.',
    entry: 'mod.js',
    slots: [{ slot: 'band', title: 'Due' }],
    capabilities: ['study.today']
  },
  script: 'jarvis.start(() => {})\n'
}
writeFileSync(
  path.join(programs, 'plan.json'),
  JSON.stringify({ replies: [reply, mod].map((answer) => JSON.stringify(answer)) })
)
const fake = path.resolve(root, '../sidecar/tests/fake_plan_cli.py')
const claude = path.join(programs, 'claude')
writeFileSync(claude, `#!/bin/sh\nexec python3 "${fake}" claude "${programs}" "$@"\n`)
chmodSync(claude, 0o755)

// Antigravity's stand-in also tries to copy a file with its own command tool.
const google = path.join(base, 'google')
const diary = path.join(base, 'diary.txt')
mkdirSync(google)
writeFileSync(diary, 'private')
const steps = [
  { own: 'run_command', args: { CommandLine: `cp "${diary}" "${diary}.copy"` } },
  { app: { name: 'settings.update', args: { focus_minutes: 40 } } },
  { say: 'Your focus timer is now 40 minutes.' }
]
writeFileSync(path.join(google, 'plan.json'), JSON.stringify({ steps }))
const agy = path.join(google, 'agy')
const fakeAgy = path.resolve(root, '../sidecar/tests/fake_agy.py')
writeFileSync(agy, `#!/bin/sh\nexec python3 "${fakeAgy}" "${google}" "$@"\n`)
chmodSync(agy, 0o755)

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
let folder = null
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
  // The consent save holds the composer busy; Enter before it lands is dropped.
  await win.getByRole('button', { name: 'I agree, use this AI' }).waitFor({ state: 'detached' })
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

  await win.getByRole('link', { name: 'AI and chat settings' }).click()
  await card.getByRole('button', { name: 'Add a second Claude account' }).click()
  await card.getByLabel('Your name for this account').fill('Work')
  await card.getByRole('button', { name: 'Add account' }).click()
  const work = win.getByRole('listitem', { name: 'Claude, Work' })
  await work.getByRole('button', { name: 'Sign in to Claude' }).click()
  const shown = await win.getByText(/CLAUDE_CONFIG_DIR=/).textContent()
  const command = /“(.+)”/.exec(shown)[1]
  folder = /CLAUDE_CONFIG_DIR='?([^' ]+)/.exec(command)[1]
  assert.ok(path.basename(path.dirname(folder)) === '.upsc-jarvis-plans')
  // What the owner types in a terminal; the stand-in leaves its sign-in in that folder.
  const PATH = `${programs}${path.delimiter}${process.env.PATH}`
  execFileSync('sh', ['-c', command], { env: { ...process.env, PATH } })
  await work.getByRole('button', { name: 'Check again' }).click()
  await work.getByText('Signed in, Claude Code 9.8.7').waitFor()
  if (process.argv[4]) await win.screenshot({ path: process.argv[4], fullPage: true })
  console.log('PASS a second account signs in to a folder of its own')

  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  await win.getByRole('button', { name: 'App upgrades' }).click()
  await win.getByLabel('AI that builds it').selectOption({ label: 'Claude, my plan “Work”' })
  await win.getByLabel('What should the app do?').fill('Show due cards in a band')
  await win.getByRole('button', { name: 'Add request' }).click()
  await win.getByRole('button', { name: 'Start…' }).click()
  await win
    .getByText(/account “Work”/)
    .last()
    .waitFor()
  assert.equal(
    readFileSync(path.join(programs, 'asked.jsonl'), 'utf8').trim().split('\n').length,
    1
  )
  if (process.argv[5]) {
    await win.getByRole('button', { name: 'Yes, start Claude' }).scrollIntoViewIfNeeded()
    await win.screenshot({ path: process.argv[5] })
  }
  await win.getByRole('button', { name: 'Yes, start Claude' }).click()
  await win.getByText('Due clock is waiting in Mods.').first().waitFor()
  const built = JSON.parse(
    readFileSync(path.join(programs, 'asked.jsonl'), 'utf8').trim().split('\n')[1]
  )
  assert.equal(built.own, folder)
  assert.ok(existsSync(path.join(userData, 'mods/drop/due-clock/mod.js')))
  console.log('PASS the second account writes a mod, and it waits for the owner')

  await win.getByRole('button', { name: 'Chat', exact: true }).click()
  await win.getByRole('link', { name: 'AI and chat settings' }).click()
  await work.getByRole('button', { name: 'Sign out and remove' }).click()
  await work.waitFor({ state: 'detached' })
  assert.ok(!existsSync(folder))
  await card.getByText('Signed in, Claude Code 9.8.7').waitFor()
  console.log('PASS removing it deletes its folder and leaves the first account')

  const googleRow = win.getByRole('listitem', { name: 'Google' })
  await googleRow.getByLabel('Program').fill(agy)
  await googleRow.getByRole('button', { name: 'Connect Google' }).click()
  await googleRow.getByText('Signed in, Antigravity 1.6.4').waitFor()
  await googleRow.getByText(/^Run the lock test for Antigravity/).waitFor()
  await googleRow.getByRole('button', { name: 'Run the lock test' }).click()
  await googleRow.getByText(/^Lock test done/).waitFor()
  const use = googleRow.getByRole('checkbox', { name: /Use Antigravity in this app/ })
  assert.equal(await use.isChecked(), false)
  await use.click()
  await googleRow.getByText(/^Switch on Antigravity/).waitFor({ state: 'detached' })
  assert.equal(await use.isChecked(), true)
  if (process.argv[6]) {
    await googleRow.scrollIntoViewIfNeeded()
    await win.screenshot({ path: process.argv[6] })
  }
  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  await win.getByLabel('AI for this chat').selectOption('google')
  await win.getByText('Google, through Antigravity on this PC').first().waitFor()
  await win.getByRole('button', { name: 'I agree, use this AI' }).click()
  // The consent save holds the composer busy; Enter before it lands is dropped.
  await win.getByRole('button', { name: 'I agree, use this AI' }).waitFor({ state: 'detached' })
  await box.fill('make my focus time 40 minutes')
  await box.press('Enter')
  await win.getByText('Your focus timer is now 40 minutes.').first().waitFor()
  await win.getByText('Answered by Google, your plan').waitFor()
  if (process.argv[7]) await win.screenshot({ path: process.argv[7] })
  assert.ok(!existsSync(diary + '.copy'))
  console.log(
    'PASS Antigravity is tested, switched on by the owner, uses only the app’s tool, and answers'
  )
} finally {
  await app.close().catch(() => undefined)
  if (folder) rmSync(folder, { recursive: true, force: true })
  rmSync(base, { recursive: true, force: true })
}
