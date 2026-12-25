// Run from apps/desktop after building. Chromium supplies synthetic audio, not a permission grant.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

for (const enabled of ['0', '1']) {
  const profile = mkdtempSync(join(tmpdir(), 'jarvis-mic-'))
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      process.cwd(),
      '--user-data-dir=' + profile,
      '--use-fake-device-for-media-stream',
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
    assert(await button('Record answer').isDisabled())
    await page.getByLabel('Allow microphone for this answer').check()
    await button('Record answer').click()
    if (enabled === '1') {
      await button('Stop recording').waitFor()
      await page.waitForTimeout(1500)
      await button('Stop recording').click()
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
