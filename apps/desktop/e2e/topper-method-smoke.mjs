/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
// Real window and sidecar, made-up text, no AI and no network. Build first.
// An optional folder argument receives screenshots.
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-method-smoke-'))
const shots = process.argv[2]
const transcript = [
  '0:00\nnamaste dosto welcome back',
  '0:34\nsabse pehle question ko do baar padho aur',
  '0:39\ndirective word ke neeche line lagao',
  '1:19\nphir introduction likho do line mein',
  '3:42\nlast mein conclusion likho jo aage ka raasta dikhaye'
].join('\n')
let app

async function launch() {
  app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    cwd: root,
    args: [
      root,
      `--user-data-dir=${path.join(scratch, 'profile')}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ]
  })
  const win = await app.firstWindow()
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  return win
}
async function panel(win) {
  await win.getByRole('link', { name: 'Mains', exact: true }).click()
  const found = win.getByRole('region', { name: 'Topper method', exact: true })
  await found.waitFor({ timeout: 40000 })
  return found
}
async function open(card) {
  await card.getByRole('button', { name: 'Use on an answer' }).click()
  await card.getByLabel('Your answer').selectOption({ index: 1 })
  await card.getByRole('region', { name: 'Checklist' }).waitFor()
}
const shot = (card, name) =>
  shots ? card.screenshot({ path: path.join(shots, `${name}.png`) }) : undefined

try {
  let win = await launch()
  let card = await panel(win)
  await card.getByText(/No method saved yet/).waitFor({ timeout: 40000 })
  await card.getByRole('button', { name: 'Make a method' }).click()
  await card.getByLabel('Transcript or notes').fill(transcript)
  await card.getByRole('button', { name: 'Find steps', exact: true }).click()
  await card.getByText(/0 of 3 steps kept/).waitFor()
  await card.getByRole('checkbox', { name: 'Keep step 1' }).check()
  await card.getByRole('button', { name: 'Add my own step' }).click()
  await card.getByLabel('Step 4', { exact: true }).fill('Give one example with each point')
  await card.getByLabel('Title').fill('Seven minute answers')
  await shot(card, 'editor')
  await card.getByRole('button', { name: 'Save method' }).click()
  await card.getByText('Steps (2)').waitFor()
  console.log('PASS  steps found in a transcript, one kept, one written by hand, saved')

  const request = (method, address, body) =>
    win.evaluate((r) => window.jarvis.api(r), { method, path: address, body })
  const { body: attempt } = await request('POST', '/mains/attempts', {
    prompt: 'Discuss village ponds.',
    marks: 10
  })
  const submitted = await request('POST', `/mains/attempts/${attempt.id}/submit`, {
    revision: attempt.revision,
    answer: 'Ponds store rain. For example, one village kept its well full all summer.'
  })
  assert.equal(submitted.status, 200)

  await open(card)
  const step = (name) => card.getByRole('group', { name })
  await step(/^Sabse pehle/)
    .getByRole('button', { name: 'Missed' })
    .click()
  await step(/^Give one example/)
    .getByRole('button', { name: 'Done' })
    .click()
  await card.getByText('2 of 2 steps ticked by you: 1 done, 1 missed').waitFor()
  await shot(card, 'checklist')
  await card.getByRole('button', { name: 'Ask AI where each step is' }).click()
  await card
    .getByText(/Study AI|No AI model|provider/)
    .first()
    .waitFor()
  await card.getByText('2 of 2 steps ticked by you: 1 done, 1 missed').waitFor()
  console.log('PASS  ticks on a submitted answer; without AI the reason is shown and ticks stay')
  await app.close()

  win = await launch()
  card = await panel(win)
  await card.getByText('Steps (2)').waitFor({ timeout: 40000 })
  await open(card)
  await card.getByText('2 of 2 steps ticked by you: 1 done, 1 missed').waitFor()
  const pressed = (name, tick) =>
    card
      .getByRole('group', { name })
      .getByRole('button', { name: tick })
      .getAttribute('aria-pressed')
  assert.equal(await pressed(/^Sabse pehle/, 'Missed'), 'true')
  assert.equal(await pressed(/^Give one example/, 'Done'), 'true')
  console.log('PASS  method and ticks are there after a restart')

  await win.getByRole('link', { name: 'Focus Browser', exact: true }).click()
  await win.getByRole('button', { name: 'Make an answer method' }).click()
  await win.getByText(/No video is open/).waitFor()
  console.log('PASS  Focus Browser without a video says so')
} finally {
  await app?.close().catch(() => {})
  await rm(scratch, { recursive: true, force: true })
}
