/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Run from apps/desktop after building, with the sidecar's python first in PATH. No call leaves this computer.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const profile = mkdtempSync(join(tmpdir(), 'jarvis-room-'))
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    process.cwd(),
    '--user-data-dir=' + profile,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  env: { ...process.env, JARVIS_SIDECAR_BIN: resolve('e2e', 'interview_room_fixture.py') }
})
const seen = () => JSON.parse(readFileSync(join(profile, 'seen.json'), 'utf8'))
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  const problems = []
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    if (process.env.ROOM_EVIDENCE)
      await page.screenshot({ path: join(process.env.ROOM_EVIDENCE, name + '.png') })
  }
  // The mouth of the member who asks changes from frame to frame; the picture must really move.
  const moves = () =>
    page.evaluate(async () => {
      const canvas = document.querySelector('[role=dialog] canvas')
      const take = () => canvas.toDataURL('image/jpeg', 0.5)
      const first = take()
      await new Promise((done) => setTimeout(done, 400))
      return first !== take()
    })
  await page.getByRole('link', { name: 'Interview', exact: true }).first().click()
  const panel = page.getByRole('region', { name: 'Interview room' })
  await panel.waitFor()

  // The sample room needs no server.
  await button('See the panel').click()
  const room = page.getByRole('dialog', { name: 'Interview room' })
  await room.getByText('Chairperson is asking').waitFor()
  assert(await moves(), 'the picture stands still')
  await shot('1-sample')
  await page.keyboard.press('Escape')
  await room.waitFor({ state: 'detached' })
  assert.throws(seen, 'the sample asked the server')

  await panel.getByText('Phone interview with your agent').click()
  await page.getByLabel('Address of your interview server').fill('https://room.example.test')
  await page.getByLabel('Topics, separated by commas').fill('Water, Panchayati Raj')
  await button('Save these choices').click()
  await button('I agree').click()
  await button('Prepare interview').click()
  await button('Open the room').click()
  await room.getByText('Member 3 is asking').waitFor()
  await shot('2-asking')
  await room.getByText('The panel is listening').waitFor()
  await shot('3-listening')
  await button('Leave (Esc)').click()
  await room.waitFor({ state: 'detached' })
  const count = seen().now
  await page.waitForTimeout(2500)
  assert.equal(seen().now, count, 'the closed room still asks the server')

  await button('Get the result').click()
  await page.getByText('60 of 100').waitFor()
  await page.getByLabel('Your answer 1').fill('To work in a district.')
  await shot('4-result')
  await button('Save on this PC').click()
  await page.getByText(/deleted on the server/).waitFor()
  assert.equal(seen().deleted, 1)
  assert.deepEqual(seen().setup.topics, ['Water', 'Panchayati Raj'])
  assert.deepEqual(problems, [])
  console.log('PASS panel room with a fake server')
} catch (error) {
  const page = await app.firstWindow()
  console.error((await page.locator('body').innerText()).slice(0, 2500))
  throw error
} finally {
  await app.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
