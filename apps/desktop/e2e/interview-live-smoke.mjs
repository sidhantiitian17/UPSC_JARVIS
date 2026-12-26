// Run from apps/desktop after building, with the sidecar's python first in PATH. No call leaves this computer.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const profile = mkdtempSync(join(tmpdir(), 'jarvis-live-'))
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    process.cwd(),
    '--user-data-dir=' + profile,
    '--use-fake-device-for-media-stream',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  env: { ...process.env, JARVIS_SIDECAR_BIN: resolve('e2e', 'interview_live_fixture.py') }
})
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
const seen = () => JSON.parse(readFileSync(join(profile, 'seen.json'), 'utf8'))
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const problems = []
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const button = (name) => page.getByRole('button', { name, exact: true })
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const shot = async (name) => {
    if (process.env.LIVE_EVIDENCE)
      await page
        .getByRole('region', { name: 'Live interview' })
        .screenshot({ path: join(process.env.LIVE_EVIDENCE, name + '.png') })
  }
  await page.getByRole('link', { name: 'Interview', exact: true }).first().click()
  await page.getByText(/Your voice goes to Google/).waitFor()
  await shot('1-notice')
  await button('I agree, turn on live interview').click()
  await button('Start with the microphone').waitFor()
  await shot('2-ready')
  await button('Start with the microphone').click()
  await page.getByText('Why this service?').waitFor()
  await page.getByText('I want to work in a distrikt.').waitFor()
  await page.getByText(/Microphone on and listening/).waitFor()
  await shot('3-talking')
  assert.equal(seen().open, 1)
  await button('Stop').click()
  const box = page.getByLabel('Your answer 1')
  await box.fill('I want to work in a district.')
  await shot('4-review')
  const after = seen()
  assert.equal(after.open, 0)
  assert(after.loudest > 500, 'the microphone sound did not arrive: ' + JSON.stringify(after))
  assert(after.samples >= 5 * 1600)
  await button('Save without a score').click()
  await page.getByText(/Saved 1 answer/).waitFor()
  await page.getByText('No AI score asked.').waitFor()

  // Leaving the screen ends the next one, and the microphone with it.
  await button('Start with the microphone').click()
  await page.getByText(/Microphone on and listening/).waitFor()
  assert.equal(seen().open, 1)
  await page.getByRole('link', { name: 'Today', exact: true }).first().click()
  for (let i = 0; i < 40 && seen().open; i++) await page.waitForTimeout(100)
  assert.equal(seen().open, 0)
  assert.deepEqual(problems, [])
  console.log('PASS live interview with a fake server', JSON.stringify(after))
} catch (error) {
  const page = await app.firstWindow()
  console.error((await page.locator('body').innerText()).slice(0, 2500))
  throw error
} finally {
  await app.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
