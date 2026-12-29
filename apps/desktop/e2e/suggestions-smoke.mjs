/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Real window and sidecar, AI off: every suggestion the assistant makes by itself. Build first.
// node e2e/suggestions-smoke.mjs [folder for pictures]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-suggestions-smoke-'))
const pdf = path.join(userData, 'Indian Polity sample.pdf')
const pictures = process.argv[2]
const sidecar = path.resolve(root, '../sidecar')
const fixture = (step, target = userData) =>
  execFileSync(
    'uv',
    [
      'run',
      '--project',
      sidecar,
      'python',
      path.join(root, 'e2e/suggestions_fixture.py'),
      step,
      target
    ],
    { cwd: sidecar, stdio: 'inherit' }
  )

let app, win
async function open() {
  app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      root,
      `--user-data-dir=${userData}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(20_000)
  await win.getByRole('link', { name: 'Agent', exact: true }).waitFor()
}
async function ready() {
  for (let i = 0; i < 120; i++) {
    if ((await api('GET', '/agent/state')).status === 200) return
    await win.waitForTimeout(500)
  }
  throw new Error('The engine did not start.')
}
const api = (method, url, body) =>
  win.evaluate((request) => window.jarvis.api(request), { method, path: url, body })
const card = () => win.getByRole('region', { name: 'Agent suggestion' })
async function said(text, picture) {
  await card().getByText(text).waitFor()
  if (pictures) await win.screenshot({ path: path.join(pictures, `${picture}.png`) })
  console.log(`PASS ${picture}`)
}

try {
  fixture('pdf', pdf)
  await open()
  await ready()
  assert.equal((await api('POST', '/library/documents', { path: pdf })).status, 200)
  const { preferences, revision } = (await api('GET', '/agent/state')).body
  const settings = {
    ...preferences,
    proactive: true,
    daily_wakes: 10,
    plan_time: '00:00',
    evening_time: '23:59',
    expected_revision: revision
  }
  assert.equal((await api('PUT', '/agent/preferences', settings)).status, 200)
  const today = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

  // The form is open in this made-up cycle.
  const year = new Date(Date.now() + 200 * 86_400_000).getFullYear()
  const dates = { form_opens: today(-1), form_closes: today(30), prelims: `${year}-12-01` }
  await api('PUT', '/exam-calendar', {
    year,
    ...dates,
    mains: `${year + 1}-03-01`,
    reminders: true,
    confirmed: true
  })
  await win.reload()
  await said('ka form khul gaya hai', '1-exam-form')
  await card().getByRole('button', { name: 'Form bhar diya' }).click()
  await card().waitFor({ state: 'detached' })
  assert.equal((await api('GET', '/exam-calendar')).body.saved.form_done, true)

  // A focus block that ended two minutes ago.
  await win.addInitScript(() => {
    if (sessionStorage.getItem('smoke-block')) return
    sessionStorage.setItem('smoke-block', 'yes')
    const endsAt = Date.now() - 120_000
    const state = { status: 'running', kind: 'focus', totalMs: 60_000, bankedMs: 0 }
    localStorage.setItem(
      'jarvis.timer.v1',
      JSON.stringify({
        state: { ...state, endsAt, segmentStart: endsAt - 60_000 },
        savedAt: endsAt
      })
    )
  })
  await win.reload()
  await said('Focus block poora hua', '2-break')
  await card().getByRole('button', { name: 'Break shuru karein' }).click()
  await card().waitFor({ state: 'detached' })
  await win
    .getByRole('button', { name: /^(Stop|Skip)/ })
    .first()
    .click()
  await app.close()

  fixture('away')
  await open()
  await said('Wapas aa gaye', '3-comeback')
  await card().getByRole('button', { name: 'Abhi nahi' }).click()
  await app.close()

  fixture('questions')
  await open()
  await said('3 sawaal phir se dekhne laayak hain', '4-sure-mistakes')
  await card().getByRole('button', { name: 'Phir se try karein' }).click()
  await win.getByRole('heading', { name: 'Sure, but the answer was another' }).waitFor()
  await app.close()

  fixture('mock')
  await open()
  await said('Mock poora hua', '5-after-mock')
  await card().getByRole('button', { name: 'Topic dekhein' }).click()
  await win.getByRole('heading', { name: /^After the mock/ }).waitFor()
  await win.getByRole('button', { name: 'Open Indian Polity sample, page 7' }).waitFor()
  if (pictures) await win.screenshot({ path: path.join(pictures, '6-after-mock-panel.png') })
  console.log('PASS 6-after-mock-panel')

  // With a plan, one thing at a time.
  await api('POST', '/agent/run', { action: 'plan.commit_today', args: { free_hours: 4 } })
  await win.getByRole('link', { name: 'Today', exact: true }).click()
  await win.reload()
  // The mistakes are a new suggestion on this made-up day; put them aside first.
  await card().getByRole('button', { name: 'Abhi nahi' }).click()
  await win.reload()
  await said('Abhi ka ek kaam', '7-one-thing')
  await card().getByRole('button', { name: 'Kitab kholein, page 7' }).waitFor()
} finally {
  await app?.close().catch(() => undefined)
  rmSync(userData, { recursive: true, force: true })
}
