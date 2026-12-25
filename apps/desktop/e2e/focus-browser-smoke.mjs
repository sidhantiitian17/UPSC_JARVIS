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
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    root,
    `--user-data-dir=${userData}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(6000)
  const nav = win.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  const input = win.getByRole('textbox', { name: 'Study URL' })
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const count = () =>
    app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.length
    )
  const initial = await count()
  for (const url of ['file:///invalid', 'https://127.0.0.1/', 'http://example.org']) {
    await input.fill(url)
    await input.press('Enter')
    await win.getByText(/Use a public HTTPS/).waitFor()
    assert.equal(await count(), initial)
  }
  await app.evaluate(({ session }) => {
    session.fromPartition('focus-browser').protocol.handle(
      'https',
      () =>
        new Response('<h1>Study fixture</h1><p>Constitution of India · Fundamental Rights</p>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        })
    )
  })
  const url = 'https://study.example/'
  for (const leave of [false, true]) {
    await input.fill(url)
    await input.press('Enter')
    await win.getByText('Page opened').waitFor()
    assert.equal(await count(), initial + 1)
    const isolated = await app.evaluate(async ({ BrowserWindow, session }) => {
      const guest = BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents
      const prefs = guest.getLastWebPreferences()
      return (
        guest.session !== session.defaultSession &&
        !guest.session.isPersistent() &&
        prefs.sandbox &&
        prefs.contextIsolation &&
        !prefs.nodeIntegration &&
        (await guest.executeJavaScript(`document.body.textContent.includes('Study fixture') &&
          !window.jarvis && !window.require && Notification.permission === 'denied' &&
          window.open('https://study.example/') === null`))
      )
    })
    assert.equal(isolated, true)
    await win.evaluate(() =>
      window.jarvis.ext['focus-browser'].resize({ x: 150, y: 220, width: 350, height: 200 })
    )
    assert.equal(
      await app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].contentView.children.at(-1).getBounds().width
      ),
      350
    )
    if (leave) await nav.getByRole('link', { name: 'Today', exact: true }).click()
    else await win.getByRole('button', { name: 'Close page' }).click()
    await win.getByText('Page opened').waitFor({ state: 'hidden' })
    assert.equal(await count(), initial)
  }
  console.log('PASS blocked URLs, isolated guest, close, reopen and route cleanup')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
