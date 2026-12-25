// Pass an absolute Y4M path with a visible face, shoulders and hands.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

assert(process.argv[2] && process.env.JARVIS_VISION_DIR)
const profile = mkdtempSync(join(tmpdir(), 'jarvis-camera-'))
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    process.cwd(),
    '--user-data-dir=' + profile,
    '--use-fake-device-for-media-stream',
    '--use-file-for-fake-video-capture=' + process.argv[2],
    ...(process.platform === 'linux'
      ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
      : [])
  ]
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.getByRole('link', { name: 'Interview', exact: true }).first().click()
  await button('Start text practice').click()
  const draft = page.getByLabel('Private answer draft')
  await draft.fill('First')
  const start = button('Calibrate camera')
  const allow = page.getByLabel('Allow camera for this question')
  assert(await start.isDisabled())
  assert.equal(await page.evaluate(() => document.querySelector('video')?.srcObject ?? null), null)
  await allow.check()
  await start.click()
  await page.getByText(/Hand fidget: [0-9]+%/).waitFor()
  const cues = await page.getByLabel('Camera estimates').innerText()
  console.log(cues)
  if (process.env.STILL_FEED) {
    assert.match(cues, /Hand fidget: 0%/)
    assert.match(cues, /Posture: 100%/)
  }
  assert.match(cues, /Eye contact: \d+%/)
  assert.match(cues, /Posture: \d+%/)
  assert.match(cues, /Head pose: yaw -?\d+°/)
  await button('Stop camera').click()
  await page.getByText('Coaching report', { exact: true }).click()
  await page.getByText(/Practice score: \d+\/100/).waitFor()
  await page.getByText(/Audio unavailable/).waitFor()
  await page.getByText(/Camera timeline/).click()
  await page
    .getByText(/s · lens/)
    .first()
    .waitFor()
  await allow.check()
  await start.click()
  await page.getByText(/Hand fidget: [0-9]+%/).waitFor()
  assert.equal(await page.getByText(/Camera timeline/).count(), 0)
  await page.evaluate(() => {
    window.track = document.querySelector('video').srcObject.getVideoTracks()[0]
  })
  await button('Next question (clears draft)').click()
  assert.equal(await page.evaluate(() => window.track.readyState), 'ended')
  assert(await start.isDisabled())
  await app.evaluate(({ session }) => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    )
    session.defaultSession.setPermissionCheckHandler(() => false)
  })
  await draft.fill('Second')
  await allow.check()
  await start.click()
  await page.getByText(/Camera unavailable\. Check/).waitFor()
  await draft.press('End')
  await draft.press('!')
  assert.equal(await draft.inputValue(), 'Second!')
  assert(await start.isDisabled())
  console.log('PASS local inference, cleanup and denial with editable draft')
} finally {
  await app.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
