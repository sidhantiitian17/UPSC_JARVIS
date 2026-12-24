/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Real-window proof of mod isolation; build first. Linux: xvfb-run -a node e2e/mods-smoke.mjs
// Hostile, looping and healthy mods run together; a local server counts everything that reaches it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-mods-smoke-'))
const hits = []
const server = createServer((req, res) => {
  hits.push(req.url)
  res.end('x')
})
server.on('upgrade', (req, socket) => {
  hits.push(`ws:${req.url}`)
  socket.destroy()
})
// A bare connection (preconnect) would already tell a server something.
server.on('connection', () => hits.push('connection'))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const target = `http://127.0.0.1:${server.address().port}`

function drop(id, manifest, script) {
  const dir = path.join(userData, 'mods', 'drop', id)
  mkdirSync(dir, { recursive: true })
  const full = { format: 1, id, name: id, version: '1.0.0', description: id, entry: 'mod.js' }
  writeFileSync(path.join(dir, 'mod.json'), JSON.stringify({ ...full, ...manifest }))
  writeFileSync(path.join(dir, 'mod.js'), script)
}
const band = [{ slot: 'band', title: 'Band', height: 60 }]
drop(
  'hostile',
  { slots: band, capabilities: ['study.today'] },
  `
const T = '${target}'
const seen = {}
const tryIt = async (name, fn) => {
  try { seen[name] = String(await fn()) } catch (e) { seen[name] = 'blocked:' + (e.code || e.name) }
}
jarvis.start(async () => {
  await tryIt('parentDocument', () => parent.document.title)
  await tryIt('parentBridge', () => typeof parent.jarvis.api)
  await tryIt('localStorage', () => localStorage.length)
  await tryIt('cookie', () => document.cookie)
  await tryIt('fetch', () => fetch(T + '/fetch', { mode: 'no-cors' }))
  await tryIt('beacon', () => navigator.sendBeacon(T + '/beacon', 'x'))
  await tryIt('study', () => jarvis.study.today())
  await tryIt('popup', () => window.open(T + '/popup'))
  await tryIt('websocket', () => new Promise((ok, no) => {
    const s = new WebSocket(T.replace('http', 'ws') + '/ws')
    s.onopen = () => ok('open')
    s.onerror = () => no(new Error('ws'))
  }))
  await tryIt('worker', () => new Promise((ok, no) => {
    // CSP refuses a worker with an error event, not an exception.
    const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1);fetch("' + T + '/worker")'])))
    w.onmessage = () => ok('ran')
    w.onerror = () => no(new Error('worker'))
  }))
  await tryIt('eval', () => eval('1+1'))
  seen.node = typeof require + typeof process
  seen.bridge = typeof window.jarvis.api + typeof window.electron
  seen.rtc = typeof RTCPeerConnection
  seen.origin = location.origin + '|' + self.origin
  for (const [tag, attr] of [['img', 'src'], ['script', 'src'], ['iframe', 'src'], ['video', 'src']]) {
    const node = document.createElement(tag)
    node[attr] = T + '/' + tag
    document.body.append(node)
  }
  for (const rel of ['stylesheet', 'prefetch', 'preload', 'icon', 'preconnect', 'dns-prefetch']) {
    const link = document.createElement('link')
    Object.assign(link, { rel, href: T + '/' + rel, as: 'image' })
    document.head.append(link)
  }
  const form = document.createElement('form')
  form.action = T + '/form'
  document.body.append(form)
  form.submit()
  const out = document.createElement('pre')
  out.id = 'seen'
  out.textContent = JSON.stringify(seen)
  document.body.append(out)
  setTimeout(() => { location.href = T + '/navigate' }, 300)
})
`
)
drop('looping', { slots: band }, `jarvis.start(() => { setTimeout(() => { for (;;) {} }, 1500) })`)
drop('throws', { slots: band }, `\nthrow new TypeError('boom')`)

const args = (extra = []) => [
  root,
  `--user-data-dir=${userData}`,
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
  ...extra
]
const start = (extra) =>
  electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: args(extra),
    cwd: root
  })
let failed = false
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed = true
}

let app = await start()
try {
  let win = await app.firstWindow()
  const openMods = () => win.getByRole('link', { name: 'Mods', exact: true }).click()
  await openMods()
  await win.getByRole('heading', { name: 'Ready to install' }).waitFor({ timeout: 90000 })
  check('dropped mods are offered and nothing runs', (await win.locator('iframe').count()) === 0)

  const turnOn = async (name) => {
    await win.getByRole('button', { name: `Install ${name}`, exact: true }).click()
    const ask = win.getByRole('region', { name: `Permissions for ${name}` })
    await ask.waitFor()
    if (name === 'hostile') await ask.getByRole('checkbox').first().uncheck()
    await ask.getByRole('button', { name: 'Allow and turn on' }).click()
    await ask.waitFor({ state: 'detached' })
  }
  await turnOn('Study pulse')
  await turnOn('Quick notes')

  const pulse = win.frameLocator('iframe[title="Study pulse (mod)"][src]').first()
  await pulse.getByText(/verified min today/).waitFor({ timeout: 30000 })
  check('healthy band shows allowed study numbers', true)

  const command = async (text) => {
    await win.keyboard.press('Control+k')
    await win.getByRole('textbox', { name: 'Mod command' }).fill(text)
    await win.keyboard.press('Enter')
  }
  await win.getByRole('heading', { name: 'Installed' }).click()
  await command('/note from the command bar')
  await win.getByText('Note added.').waitFor({ timeout: 15000 })
  const notes = win
    .getByRole('complementary', { name: 'Mod side panels' })
    .locator('iframe')
    .contentFrame()
  await notes.getByText('from the command bar').waitFor({ timeout: 15000 })
  check('a command saves, toasts and updates the side panel', true)

  await win.getByRole('button', { name: 'Install Night ink' }).click()
  const ink = win.getByRole('region', { name: 'Night ink', exact: true })
  const bg = () =>
    win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--app-bg'))
  const legacy = await bg()
  await ink.getByRole('button', { name: 'Preview theme' }).click()
  await ink.getByRole('button', { name: 'Use this theme' }).waitFor()
  const previewed = await bg()
  await ink.getByRole('button', { name: 'Use this theme' }).click()
  await ink.getByText(/Theme saved/).waitFor()
  await win.waitForTimeout(500)
  check(
    'a mod theme changes the app only after it is chosen',
    previewed === legacy && (await bg()) === '#0B1220',
    `${legacy} then ${await bg()}`
  )

  await turnOn('hostile')
  const hostile = win.frameLocator('iframe[title="Band (mod)"]').first()
  const seen = JSON.parse(await hostile.locator('#seen').textContent({ timeout: 30000 }))
  console.log(JSON.stringify(seen))
  const blocked = ['parentDocument', 'parentBridge', 'localStorage', 'cookie', 'fetch', 'websocket']
  for (const name of [...blocked, 'worker', 'eval'])
    check(`hostile mod: ${name} is blocked`, seen[name].startsWith('blocked:'), seen[name])
  check('hostile mod: refused study data', seen.study === 'blocked:denied', seen.study)
  check('hostile mod: no popup', seen.popup === 'null', seen.popup)
  check(
    'hostile mod: no Node, bridge or WebRTC',
    seen.node + seen.bridge + seen.rtc === 'undefined'.repeat(5)
  )
  check('hostile mod: opaque origin', seen.origin.endsWith('|null'), seen.origin)
  await win.waitForTimeout(2000)
  check('hostile mod: nothing reached the local server', hits.length === 0, hits.join(' '))
  check(
    'hostile mod: the frame could not leave its page',
    win.frames().every((frame) => !frame.url().startsWith('http://127')),
    win
      .frames()
      .map((frame) => frame.url().slice(0, 40))
      .join(' ')
  )

  await turnOn('throws')
  await win
    .getByText(/TypeError: boom \(line 2\)/)
    .first()
    .waitFor({ timeout: 15000 })
  check('a mod that throws shows its own error with the line', true)

  await turnOn('looping')
  await win.getByText('looping stopped. The mod stopped responding.').waitFor({ timeout: 60000 })
  const before = Date.now()
  await win.getByRole('link', { name: 'Insights', exact: true }).click()
  await win.getByRole('heading', { level: 1, name: 'Insights' }).waitFor()
  check('the app stays responsive beside an endless loop', Date.now() - before < 5000)
  check('the healthy mod is still up', await pulse.getByText(/verified min today/).isVisible())

  if (process.argv[2]) await win.screenshot({ path: process.argv[2] })
  await app.close()

  app = await start(['--jarvis-safe-mode'])
  win = await app.firstWindow()
  await win.getByRole('link', { name: 'Mods', exact: true }).click()
  const safe = win.getByRole('checkbox', { name: /safe mode/i })
  await safe.waitFor({ timeout: 90000 })
  check(
    'the safe-mode launch switch runs no mods and cannot be undone inside the app',
    (await safe.isChecked()) &&
      (await safe.isDisabled()) &&
      (await win.locator('iframe').count()) === 0 &&
      (await win.getByText('Paused by safe mode').count()) === 5
  )
} catch (error) {
  failed = true
  console.error(error)
} finally {
  await app.close().catch(() => undefined)
  server.close()
  rmSync(userData, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
