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
        ? '<a href="/shorts/shorts00001">Practice</a><ytmusic-responsive-list-item-renderer><a href="/watch?v=abcdefghijk">Raag</a></ytmusic-responsive-list-item-renderer>'
        : `<title>Raag</title><script type="data">{"videoDetails":{"videoId":"${new URL(req.url).searchParams.get('v')}","title":"Raag","lengthSeconds":"${req.url.includes('shorts') ? 40 : 2400}"}}</script><video loop src="data:audio/wav;base64,${wav.toString('base64')}"></video><button class="next-button" onclick="document.title='Next song'; history.pushState({},'', '/watch?v=12345678901')">Next</button>
           `
      return new Response(html, { headers: { 'Content-Type': 'text/html' } })
    })
  })
  const toggle = win.getByRole('switch', { name: 'YouTube Shorts' })
  await nav.getByRole('link', { name: 'Settings' }).click()
  await toggle.waitFor()
  assert.equal(await toggle.isChecked(), false)
  await toggle.click()
  await win.getByRole('switch', { name: 'YouTube Shorts', checked: true }).waitFor()
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  await win.getByRole('button', { name: 'YouTube', exact: true }).click()
  await win.getByRole('switch', { name: 'YouTube Shorts', checked: true }).waitFor()
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const shortsCount = () =>
    win.evaluate(
      async () =>
        (await window.jarvis.ext.player.search('youtube', 'practice')).filter(
          (item) => item.title === 'Practice'
        ).length
    )
  assert.equal(await shortsCount(), 1)
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const openVideo = (id) =>
    win.evaluate(async (video) => {
      const player = window.jarvis.ext.player
      return (await player.open('youtube', video))?.videoId ?? null
    }, id)
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const nowOpen = () =>
    win.evaluate(async () => (await window.jarvis.ext.player.nowPlaying())?.videoId ?? null)
  assert.equal(await openVideo('abcdefghijk'), 'abcdefghijk')
  await win.evaluate(() => window.jarvis.ext.player.shorts(false))
  await new Promise((done) => setTimeout(done, 1000))
  assert.equal(await nowOpen(), 'abcdefghijk', 'a long lecture stays')
  await win.evaluate(() => window.jarvis.ext.player.shorts(true))
  assert.equal(await openVideo('shorts00001'), 'shorts00001')
  await toggle.click()
  await win.waitForFunction(async () => !(await window.jarvis.ext.player.nowPlaying()))
  await win.getByRole('switch', { name: 'YouTube Shorts', checked: false }).waitFor()
  await win.getByRole('button', { name: 'YouTube Music', exact: true }).click()
  assert.equal(await shortsCount(), 0)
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
    await win.evaluate(() => window.jarvis.ext.player.open('youtube', 'shorts00001')),
    null
  )
  assert.equal(
    await win.evaluate(
      async () => (await window.jarvis.ext.player.open('youtube', 'abcdefghijk')).locked
    ),
    true
  )
  // A click in the app's own feed is the owner's approval: it plays at once.
  assert.equal(
    await win.evaluate(
      async () => (await window.jarvis.ext.player.open('youtube', 'abcdefghijk', true)).locked
    ),
    false
  )
  assert.equal(
    await win.evaluate(async () => (await window.jarvis.ext.player.play()).playing),
    false
  )
  const advanced = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents
      .executeJavaScript(`(()=>{
       const v=document.querySelector('video')
       let advanced=false
       v.addEventListener('ended',()=>{advanced=true})
       v.dispatchEvent(new Event('ended'))
       return advanced
    })()`)
  )
  assert.equal(advanced, false)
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
