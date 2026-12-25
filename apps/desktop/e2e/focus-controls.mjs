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
let app = await electron.launch(options)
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
  await app.evaluate(({ session }) => {
    session.fromPartition('focus-browser').protocol.handle('https', (req) => {
      if (req.url.includes('doubleclick.net'))
        return new Response('document.querySelector("output").textContent="Ad loaded"')
      return new Response(
        `<body style="padding:32px;font:22px sans-serif;background:white">
        <small>Offline YouTube fixture</small>
        <h1>Indian Polity · Fundamental Rights</h1>
        <output>Ad request blocked</output>
        <script src="https://ad.doubleclick.net/banner.js"></script>
        <p><a href="/shorts/abc">Shorts</a></p>
        <ytd-browse page-subtype="home">Home feed</ytd-browse>
        <div id="related">Recommended videos</div>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )
    })
  })
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  async function submit(url) {
    await input.fill(url)
    await input.press('Enter')
    await win
      .getByRole('status')
      .filter({ hasText: /Page opened|Shorts blocked|Use a public/ })
      .waitFor()
  }
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  async function inspect(js) {
    return app.evaluate(
      ({ BrowserWindow }, code) =>
        BrowserWindow.getAllWindows()[0]
          .contentView.children.at(-1)
          .webContents.executeJavaScript(code),
      js
    )
  }
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  async function capture(label) {
    if (process.env.FOCUS_SHOTS) {
      const { execFileSync } = await import('node:child_process')
      execFileSync('import', [
        '-window',
        'root',
        path.join(process.env.FOCUS_SHOTS, label + '.png')
      ])
    }
  }
  const shorts = 'https://m.youtube.com/shorts/abc'
  await submit(shorts)
  const blocked = (await count()) === initial
  await capture('blocked')
  await submit('https://www.youtube.com/watch?v=abc')
  const body = await inspect('document.body.innerText')
  await capture('lecture')
  const results = {
    blocked,
    hidden: body.includes('Indian Polity') && !/Shorts|Home feed|Recommended/.test(body),
    ads: body.includes('Ad request blocked'),
    break: await win.getByRole('button', { name: /5 min break/ }).isVisible()
  }
  console.log(results)
  assert.ok(Object.values(results).every(Boolean))
  await inspect("setTimeout(() => history.pushState({}, '', '/shorts/abc'), 0)")
  await win.getByText(/Shorts blocked/).waitFor()
  assert.equal(await count(), initial)
  await win.getByRole('button', { name: /Ads: blocked/ }).click()
  await submit('https://www.youtube.com/watch?v=abc')
  assert.match(await inspect('document.body.innerText'), /Ad loaded/)
  await submit(shorts)
  assert.equal(await count(), initial)
  await win.getByRole('button', { name: /5 min break/ }).click()
  await win.getByText(/End break/).waitFor()
  await submit('https://127.0.0.1/')
  assert.equal(await count(), initial)
  await submit(shorts)
  assert.match(await inspect('document.body.innerText'), /Recommended/)
  await capture('break')
  await app.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 300001
  })
  await win.getByText(/Cooldown/).waitFor()
  assert.equal(await count(), initial)
  await submit(shorts)
  assert.equal(await count(), initial)
  await capture('expired')
  console.log('PASS navigation, ad fallback, break expiry and cooldown')
  await app.close()
  app = await electron.launch(options)
  const restarted = await app.firstWindow()
  await restarted.getByRole('link', { name: 'Focus Browser' }).click()
  const after = await restarted.evaluate(() =>
    window.jarvis.ext['focus-browser'].breakTime('start')
  )
  assert.equal(after.remaining, 0, 'restart must not grant another break')
  assert.ok(after.cooldown > 0)
  await restarted.getByText(/Cooldown/).waitFor({ timeout: 6000 })
  await capture('restart')
  console.log('PASS restart retains cooldown')
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}
