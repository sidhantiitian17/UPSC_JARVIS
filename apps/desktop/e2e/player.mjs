// Synthetic native-window renderer proof; build first. Same Linux headless mode
// as launch-smoke.mjs; not a sandbox, Windows or packaged-installer sign-off.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-browser-smoke-'))
const options = {
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    root,
    `--user-data-dir=${userData}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root
}
const app = await electron.launch(options)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(6000)
  const nav = win.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  await app.evaluate(({ session }) => {
    // A short PCM clip exercises Chromium playback, not a mocked play() method.
    const wav = Buffer.alloc(8044, 128)
    wav.write('RIFF')
    wav.writeUInt32LE(8036, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(8000, 24)
    wav.writeUInt32LE(8000, 28)
    wav.writeUInt16LE(1, 32)
    wav.writeUInt16LE(8, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(8000, 40)
    session.fromPartition('focus-player').protocol.handle('https', (req) => {
      const search = !req.url.includes('/watch')
      const html = search
        ? '<ytmusic-responsive-list-item-renderer><a href="/watch?v=abcdefghijk">Raag</a></ytmusic-responsive-list-item-renderer>'
        : `<title>Raag</title><video loop src="data:audio/wav;base64,${wav.toString('base64')}"></video><button class="next-button" onclick="document.title='Next song'; history.pushState({},'', '/watch?v=12345678901')">Next</button>
           `
      return new Response(html, { headers: { 'Content-Type': 'text/html' } })
    })
  })
  await win.getByRole('button', { name: 'YouTube Music', exact: true }).click()
  const query = win.getByRole('searchbox')
  await query.fill('classical')
  await query.press('Enter')
  await win.getByRole('button', { name: 'Raag', exact: true }).click()
  const mini = win.getByRole('region', { name: 'Mini player' })
  await mini.getByText('Raag').waitFor()
  await mini.getByRole('button', { name: 'Play', exact: true }).click()
  await mini.getByRole('button', { name: 'Pause' }).waitFor()
  await nav.getByRole('link').first().click()
  await query.waitFor({ state: 'hidden' })
  await assert.rejects(win.evaluate(() => window.jarvis.ext.player.open('music', '/shorts/abc')))
  assert.equal(
    await win.evaluate(async () => (await window.jarvis.ext.player.nowPlaying()).playing),
    true
  )
  await mini.getByRole('button', { name: 'Pause' }).click()
  assert.equal(
    await win.evaluate(async () => (await window.jarvis.ext.player.nowPlaying()).playing),
    false
  )
  await mini.getByRole('button', { name: 'Next' }).click()
  await mini.getByText('Next song').waitFor()
  assert.equal(
    await win.evaluate(
      async () => (await window.jarvis.ext.player.open('youtube', 'abcdefghijk')).locked
    ),
    true
  )
  assert.equal(
    await win.evaluate(async () => (await window.jarvis.ext.player.play()).playing),
    false
  )
  await mini.getByRole('button', { name: 'Stop' }).click()
  await mini.waitFor({ state: 'hidden' })
  assert.equal(await win.evaluate(() => window.jarvis.ext.player.nowPlaying()), null)
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  await win.getByRole('button', { name: 'YouTube Music', exact: true }).click()
  await query.fill('classical')
  await query.press('Enter')
  await win.getByRole('button', { name: 'Raag', exact: true }).click()
  await mini.getByText('Raag').waitFor()
  await mini.getByRole('button', { name: 'Play', exact: true }).click()
  await mini.getByRole('button', { name: 'Pause' }).waitFor()
  console.log('Player smoke passed')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
