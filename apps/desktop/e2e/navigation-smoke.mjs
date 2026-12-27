/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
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
const launch = () =>
  electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      root,
      `--user-data-dir=${userData}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root
  })
let app = await launch()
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
  assert.equal(rail.length, 12)
  assert(rail.every(({ w, h, iw, ih }) => w >= 44 && h >= 44 && iw === 18 && ih === 18))
  console.log('PASS compact rail: twelve 44px+ targets, all icons 18px', JSON.stringify(rail[0]))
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

  // specs/side-panel.feature
  const screenWidth = (page) => page.getByRole('main').evaluate((el) => el.clientWidth)
  const before240 = await screenWidth(win)
  await win.getByRole('button', { name: 'Hide side panel' }).focus()
  await win.keyboard.press('Enter')
  assert.equal(await nav.count(), 0)
  assert.equal((await screenWidth(win)) - before240, 240)
  const show = win.getByRole('button', { name: 'Show side panel' })
  assert.equal(await show.evaluate((el) => el === document.activeElement), true)
  await app.close()
  app = await launch()
  let again = await app.firstWindow()
  const back = again.getByRole('button', { name: 'Show side panel' })
  await back.waitFor()
  assert.equal(await again.getByRole('navigation', { name: 'Main' }).count(), 0)
  await back.focus()
  await again.keyboard.press('Space')
  await again.getByRole('navigation', { name: 'Main' }).waitFor()
  console.log(
    'PASS side panel: one button hides it, a restart keeps it hidden, the button shows it'
  )

  // The app is killed one second after the choice, while something keeps saving as the study timer does.
  await again.evaluate(() => {
    setInterval(() => localStorage.setItem('smoke-timer', String(Date.now())), 1000)
  })
  await again.waitForTimeout(12000)
  await again.getByRole('button', { name: 'Hide side panel' }).click()
  await again.waitForTimeout(1000)
  const ended = new Promise((resolve) => app.process().once('exit', resolve))
  app.process().kill('SIGKILL')
  await ended
  app = await launch()
  again = await app.firstWindow()
  await again.getByRole('button', { name: 'Show side panel' }).click()
  await again.getByRole('navigation', { name: 'Main' }).waitFor()
  console.log('PASS side panel: the choice is kept even when the app is killed a second later')

  // Hidden text low on a long screen once stretched the window itself: the whole app could be
  // scrolled away, leaving an empty window.
  await again.setViewportSize({ width: 1264, height: 680 })
  const screens = await again
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.hash.slice(2)))
  assert.equal(screens.length, 12)
  for (const id of screens) {
    await again.evaluate((to) => (location.hash = `#/${to}`), id)
    await again.getByRole('heading', { level: 1 }).first().waitFor()
    await again.waitForTimeout(500)
    const moved = await again.evaluate(() => {
      for (const section of document.querySelectorAll('main details')) section.open = true
      const last = [...document.querySelectorAll('main button')].at(-1)
      last?.scrollIntoView({ block: 'start' })
      const page = document.scrollingElement
      return { extra: page.scrollHeight - page.clientHeight, top: page.scrollTop }
    })
    assert.deepEqual(moved, { extra: 0, top: 0 }, `the window scrolls away on ${id}`)
  }
  console.log('PASS only the page scrolls, never the window')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
