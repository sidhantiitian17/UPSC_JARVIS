// Run from apps/desktop after building. Chromium supplies synthetic audio, not a permission grant.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const clip = process.env.MIC_TEST_WAV
for (const enabled of ['0', '1']) {
  const profile = mkdtempSync(join(tmpdir(), 'jarvis-mic-'))
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      process.cwd(),
      '--user-data-dir=' + profile,
      '--use-fake-device-for-media-stream',
      ...(clip ? ['--use-file-for-fake-audio-capture=' + clip] : []),
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    env: { ...process.env, JARVIS_INTERVIEW_MIC: enabled }
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.getByRole('link', { name: 'Interview', exact: true }).first().click()
    await button('Start text practice').click()
    const draft = page.getByLabel('Private answer draft')
    await draft.fill('I would begin with a public consultation.')
    await page.getByText('Coaching report', { exact: true }).click()
    await page.getByText(/Practice score: unavailable/).waitFor()
    assert(await button('Record answer').isDisabled())
    await page.getByLabel('Allow microphone for this answer').check()
    if (clip) await page.getByLabel(/Analyse locally/).check()
    await button('Record answer').click()
    if (enabled === '1') {
      await button('Stop recording').waitFor()
      await page.waitForTimeout(clip ? 3200 : 1500)
      await button('Stop recording').click()
      if (clip) {
        await page.getByText(/government should listen to the people/i).waitFor({ timeout: 50000 })
        const measures = await page.getByText(/wpm ·/).innerText()
        assert.match(measures, /1[23]\d wpm · 0 pauses .*0 fillers · Pitch variation: [\d.]+ Hz/)
        console.log(measures)
        await page.getByText(/Practice score: 100\/100/).waitFor()
        assert.equal(await draft.inputValue(), 'I would begin with a public consultation.')
      }
      const audio = page.getByLabel('Recorded answer')
      await audio.evaluate((el) => el.play())
      await page.waitForFunction(() => document.querySelector('audio')?.currentTime > 0)
    } else {
      await page.getByText(/continue typing/i).waitFor()
      await draft.press('End')
      await draft.press('!')
      assert.match(await draft.inputValue(), /consultation.!$/)
    }
    await button('Next question (clears draft)').scrollIntoViewIfNeeded()
    if (process.env.MIC_EVIDENCE)
      await page.screenshot({ path: join(process.env.MIC_EVIDENCE, 'mic-' + enabled + '.png') })
    await button('Next question (clears draft)').click()
    assert.equal(await page.locator('audio').count(), 0)
    assert.equal(await page.getByText(/wpm ·/).count(), 0)
    assert(await button('Record answer').isDisabled())
    await button('Finish and clear').click()
    await button('Start text practice').click()
    assert.equal(await draft.inputValue(), '')
    console.log('PASS microphone preview enabled=' + enabled)
  } catch (error) {
    const page = await app.firstWindow()
    console.error((await page.locator('body').innerText()).slice(-1200))
    throw error
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}
