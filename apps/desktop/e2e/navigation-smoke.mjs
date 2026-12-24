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
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-nav-smoke-'))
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
  const nav = win.getByRole('navigation', { name: 'Main' })
  const today = nav.getByRole('link', { name: 'Today', exact: true })
  const ca = nav.getByRole('link', { name: 'Current Affairs' })
  await today.waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await win.waitForFunction(() => innerWidth <= 1200)
  const rail = await nav.evaluate((el) =>
    Array.from(el.querySelectorAll('a'), (link) => {
      const box = link.getBoundingClientRect()
      const icon = link.querySelector('svg').getBoundingClientRect()
      return { w: box.width, h: box.height, iw: icon.width, ih: icon.height }
    })
  )
  assert.equal(rail.length, 11)
  assert(rail.every(({ w, h, iw, ih }) => w >= 44 && h >= 44 && iw === 18 && ih === 18))
  console.log('PASS compact rail: eleven 44px+ targets, all icons 18px', JSON.stringify(rail[0]))
  const label = ca.locator('.shell-nav-label')
  await win.mouse.move(500, 50)
  assert.equal(await label.isVisible(), false)
  await ca.hover()
  assert.equal(await label.isVisible(), true)
  await label.hover()
  assert.equal(await label.isVisible(), true)
  await win.keyboard.press('Escape')
  assert.equal(await label.isVisible(), false)
  await win.mouse.move(500, 50)
  await ca.hover()
  assert.equal(await label.isVisible(), true)
  console.log('PASS compact hover: label hoverable, Escape dismisses, re-entry shows')
  await win.mouse.move(500, 50)
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press('Tab')
  const skip = win.getByRole('link', { name: 'Skip to content' })
  assert.equal(await skip.evaluate((el) => el === document.activeElement), true)
  await win.keyboard.press('Tab')
  assert.equal(await today.evaluate((el) => el === document.activeElement), true)
  assert.equal(await today.locator('.shell-nav-label').isVisible(), true)
  await win.keyboard.press('Escape')
  assert.equal(await today.locator('.shell-nav-label').isVisible(), false)
  await win.keyboard.press('Tab')
  const study = nav.getByRole('link', { name: 'Study', exact: true })
  assert.equal(await study.locator('.shell-nav-label').isVisible(), true)
  if (process.argv[2]) await win.screenshot({ path: process.argv[2] })
  await win.keyboard.press('Enter')
  // The route change lands after the key event; wait for it before asserting.
  await win.waitForFunction(() => location.hash.startsWith('#/study'))
  await nav.locator('[aria-current="page"]').filter({ hasText: 'Study' }).waitFor()
  assert.equal(await study.getAttribute('aria-current'), 'page')
  assert.equal(await today.getAttribute('aria-current'), null)
  console.log('PASS compact keyboard: current route, focus label, Escape, next entry')
  await skip.focus()
  const before = await win.evaluate(() => location.hash)
  await win.keyboard.press('Enter')
  assert.equal(await win.getByRole('main').evaluate((el) => el === document.activeElement), true)
  assert.equal(await win.evaluate(() => location.hash), before)
  console.log('PASS skip-to-content focuses main without changing HashRouter route')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 850))
  await win.waitForFunction(() => innerWidth > 1200)
  assert.equal(await label.isVisible(), true)
  await ca.focus()
  await win.keyboard.press('Escape')
  assert.equal(await label.isVisible(), true)
  console.log('PASS wide navigation: full label remains visible even after Escape')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
