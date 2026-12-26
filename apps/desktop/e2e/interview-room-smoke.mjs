/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// Run from apps/desktop after building, with the sidecar's python first in PATH. No call leaves this computer.
// ROOM_3D=1 lets a computer without a graphics card draw the lifelike people; without it such a computer
// must fall back to the drawn panel.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const inside3d = process.env.ROOM_3D === '1'
const profile = mkdtempSync(join(tmpdir(), 'jarvis-room-'))
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    process.cwd(),
    '--user-data-dir=' + profile,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ...(inside3d
      ? ['--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : [])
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
  // The members and the mouth of the one who asks must really move.
  const moves = async () => {
    const top = { clip: { x: 0, y: 120, width: 1200, height: 380 } }
    const before = await page.screenshot(top)
    await page.waitForTimeout(600)
    return !before.equals(await page.screenshot(top))
  }
  await page.getByRole('link', { name: 'Interview', exact: true }).first().click()
  const panel = page.getByRole('region', { name: 'Interview room' })
  await panel.waitFor()

  // Remembers each clip that a member begins, to see that it really plays under the page's rules.
  await page.evaluate(() => {
    window.acts = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      window.acts.push(this)
      return play.call(this)
    }
  })

  // The sample room needs no server.
  await button('See the panel').click()
  const room = page.getByRole('dialog', { name: 'Interview room' })
  await room.getByText('Chairperson is asking').waitFor()
  assert(await moves(), 'the picture stands still')
  assert.equal(await room.getByText(/made by AI/).count(), inside3d ? 1 : 0, 'the wrong look')
  await shot('1-sample')
  if (inside3d) {
    const acts = () => window.acts.some((clip) => clip.currentTime > 1 && !clip.error)
    await page.waitForFunction(acts, null, { timeout: 25000 })
    await shot('1-small-act')
  }
  await page.keyboard.press('Escape')
  await room.waitFor({ state: 'detached' })
  assert.throws(seen, 'the sample asked the server')

  await button('Fill in my DAF').click()
  await page.keyboard.type('Asha Example') // the button leads to the first field, the name
  await page.getByLabel('Optional subject').fill('Sociology')
  await shot('2-daf')
  await button('Save profile').click()
  await panel.getByText('My preparation level: Foundation').waitFor()
  await panel.getByText('My preparation level: Foundation').scrollIntoViewIfNeeded()
  await shot('2-level')
  await panel.getByText('Phone interview with your agent').click()
  await panel.getByText('The board calls you Asha Example.').waitFor()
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
  await page.getByText('The 73rd Amendment was shaky').waitFor()
  await page.getByLabel('Your answer 1').fill('To work in a district.')
  await shot('4-result')
  await button('Save on this PC').click()
  await page.getByText(/deleted on the server/).waitFor()
  assert.equal(seen().deleted, 1)
  assert.deepEqual(seen().setup.topics, ['Water', 'Panchayati Raj'])
  assert.equal(seen().setup.candidate, 'fake')
  assert.equal(seen().setup.daf.name, 'Asha Example')
  assert.notEqual(seen().setup.daf.optional_subject, 'Sociology') // a trial sends the name alone
  assert.equal(seen().setup.preparation_level.level, 'developing')
  assert.deepEqual(problems, [])
  console.log(`PASS panel room with a fake server, ${inside3d ? 'lifelike' : 'drawn'}`)
} catch (error) {
  const page = await app.firstWindow()
  console.error((await page.locator('body').innerText()).slice(0, 2500))
  throw error
} finally {
  await app.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
