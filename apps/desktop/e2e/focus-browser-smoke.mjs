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
    // The renderer keeps the guest fitted to its pane, so a layout shift from
    // the new tab bar can overwrite one manual resize; retry until it lands.
    let guestWidth = 0
    for (let i = 0; i < 30 && guestWidth !== 350; i++) {
      await win.evaluate(() =>
        window.jarvis.ext['focus-browser'].resize({ x: 150, y: 220, width: 350, height: 200 })
      )
      await win.waitForTimeout(100)
      guestWidth = await app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].contentView.children.at(-1).getBounds().width
      )
    }
    assert.equal(guestWidth, 350)
    if (leave) await nav.getByRole('link', { name: 'Today', exact: true }).click()
    else {
      // The window.open() above was denied as a pop-up window and became a
      // second tab instead, so Close page first closes that tab, then the page.
      assert.equal(await win.getByRole('tab').count(), 2)
      await win.getByRole('button', { name: 'Close page' }).click()
      await win.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 1)
      await win.getByRole('button', { name: 'Close page' }).click()
    }
    await win.getByText('Page opened').waitFor({ state: 'hidden' })
    assert.equal(await count(), initial)
  }
  console.log('PASS blocked URLs, isolated guest, close, reopen and route cleanup')

  // Full screen: the same page grows to fill the window, and Escape works from inside it too.
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  await input.fill(url)
  await input.press('Enter')
  await win.getByText('Page opened').waitFor()
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const page = () =>
    app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      const guest = window.contentView.children.at(-1)
      const [width, height] = window.getContentSize()
      return { id: guest.webContents.id, at: guest.getBounds(), width, height }
    })
  const before = await page()
  const back = win.getByRole('button', { name: 'Leave full screen (Esc)' })
  for (const inside of [false, true]) {
    // The real gate startup read may legitimately take the existing 30s API retry budget.
    // Wait for the control to be enabled; never bypass a locked gate.
    await win.getByRole('button', { name: 'Full screen', exact: true }).click({ timeout: 35_000 })
    await back.waitFor()
    await win.waitForTimeout(600)
    const full = await page()
    assert.equal(full.id, before.id)
    assert.deepEqual(full.at, { x: 0, y: 56, width: full.width, height: full.height - 56 })
    if (inside && process.argv[2]) await win.screenshot({ path: process.argv[2] })
    if (inside)
      await app.evaluate(({ BrowserWindow }) => {
        const guest = BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents
        guest.focus()
        guest.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      })
    else await win.keyboard.press('Escape')
    await back.waitFor({ state: 'hidden' })
    await win.waitForTimeout(600)
    const after = await page()
    assert.equal(after.id, before.id)
    assert.ok(after.at.width < after.width && after.at.y > 56)
    assert.equal(await win.evaluate(() => document.fullscreenElement), null)
  }
  console.log('PASS full screen with the same page, and Escape from the app and from the page')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
