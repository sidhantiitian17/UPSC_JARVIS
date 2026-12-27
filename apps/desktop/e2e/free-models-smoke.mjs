// Real window and sidecar with a stand-in for OpenCode 2: choose one of its free models, read the plan,
// tap Start, and find the mod waiting in Mods. Nothing is sent anywhere. Linux only; build first.
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = mkdtempSync(path.join(tmpdir(), 'jarvis-free-models-smoke-'))
const userData = path.join(base, 'profile')
const programs = path.join(base, 'programs')
mkdirSync(userData)
mkdirSync(programs)
const manifest = {
  format: 1,
  id: 'due-clock',
  name: 'Due clock',
  version: '1.0.0',
  description: 'Shows how many cards are due.',
  entry: 'mod.js',
  slots: [{ slot: 'band', title: 'Due' }],
  capabilities: ['study.today']
}
const write = { 'mod/mod.json': JSON.stringify(manifest), 'mod/mod.js': 'jarvis.start(() => {})\n' }
writeFileSync(
  path.join(programs, 'plan.json'),
  JSON.stringify({
    version: 'opencode v2.6.7',
    runs: [{ write, events: [{ type: 'step_start' }] }]
  })
)
copyFileSync(
  path.resolve(root, '../sidecar/tests/fake_opencode.py'),
  path.join(programs, 'fake_opencode.py')
)
const opencode = path.join(programs, 'opencode')
writeFileSync(opencode, `#!/bin/sh\nexec python3 "${programs}/fake_opencode.py" "$@"\n`)
chmodSync(opencode, 0o755)
const seen = path.join(programs, 'seen.json')

const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [root, `--user-data-dir=${userData}`, '--no-sandbox'],
  cwd: root,
  env: { ...process.env, PATH: `${programs}${path.delimiter}${process.env.PATH}` }
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60_000)
  await win.getByRole('link', { name: 'Agent', exact: true }).click()
  const choice = win.getByLabel('AI that builds it')
  assert.equal(await choice.inputValue(), 'off')
  await choice.selectOption({ label: 'DeepSeek V4.1 Flash (free, no key)' })
  await win.getByText(/Selected model: OpenCode's own free model DeepSeek/).waitFor()
  if (process.argv[2]) {
    await choice.scrollIntoViewIfNeeded()
    await win.screenshot({ path: process.argv[2] })
  }
  console.log('PASS a free model can be chosen without a key')

  await win.getByLabel('What should the app do?').fill('Show due cards in a band')
  await win.getByRole('button', { name: 'Add request' }).click()
  await win.getByRole('button', { name: 'Start…' }).click()
  await win.getByText(/no paid model and no other AI takes over/).waitFor()
  assert.ok(!existsSync(seen))
  const yes = win.getByRole('button', { name: 'Yes, start OpenCode' })
  if (process.argv[3]) {
    await yes.scrollIntoViewIfNeeded()
    await win.screenshot({ path: process.argv[3] })
  }
  console.log('PASS the plan is shown first and nothing has run')

  await yes.click()
  await win
    .getByText(/waiting in Mods/)
    .first()
    .waitFor()
  const [run] = JSON.parse(readFileSync(seen, 'utf8'))
  assert.ok(run.args.includes('opencode/deepseek-v4.1-flash-free'))
  assert.ok(existsSync(path.join(userData, 'mods/drop/due-clock/mod.js')))
  console.log('PASS one tap builds the mod, and it waits for the owner')
} finally {
  await app.close().catch(() => undefined)
  rmSync(base, { recursive: true, force: true })
}
