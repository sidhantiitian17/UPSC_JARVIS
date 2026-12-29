/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain Node script */
// After build and sidecar uv sync, run from apps/desktop with
// Linux: xvfb-run -a node e2e/lecture-smoke.mjs [optional screenshot folder]
// Windows: node e2e/lecture-smoke.mjs [optional screenshot folder]
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-lecture-smoke-'))
let app
try {
  // Empty strings still override the trusted document URL in source builds.
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (['ELECTRON_RENDERER_URL', 'JARVIS_SIDECAR_BIN'].includes(key.toUpperCase())) delete env[key]
  }
  env.JARVIS_SIDECAR_BIN = path.join(root, 'e2e', 'lecture_fixture.py')
  app = await electron.launch({
    env,
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      root,
      `--user-data-dir=${userData}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root
  })
  const win = await app.firstWindow()
  win.setDefaultTimeout(10000)
  await win.waitForFunction(async () => (await window.jarvis.status()).ready)
  await win.evaluate(() => window.jarvis.ext['focus-browser'].breakTime())
  await win
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Focus Browser' })
    .click()
  await app.evaluate(({ session }) => {
    session.fromPartition('focus-browser').protocol.handle('https', (request) =>
      request.url === 'https://youtu.be/fixture0001'
        ? // Keep both navigations inside the intercepted guest. A protocol-level
          // redirect can abort Electron's initial loadURL instead of committing it.
          new Response(
            `<script>addEventListener('load', () => setTimeout(() =>
              location.replace('https://www.youtube.com/watch?v=fixture0001'), 0))</script>`,
            { headers: { 'Content-Type': 'text/html' } }
          )
        : new Response(
            request.url.includes('youtube.com')
              ? `<title>Fundamental Rights</title><meta name="description" content="UPSC Polity">
      <style>body{background:#183153;color:white;padding:35px;font:18px sans-serif}</style>
      <div id="owner"><a href="/@study">Study fixture</a></div><h1>Fundamental Rights</h1>
      <ytd-transcript-segment-renderer>Article 14 protects equality before the law.</ytd-transcript-segment-renderer>
      <script type="data">{"videoDetails":{"videoId":"${new URL(request.url).searchParams.get('v')}","title":"Fundamental Rights","lengthSeconds":"${request.url.includes('shorts') ? 40 : 2400}"}}</script>
      <video></video>`
              : `<style>body{padding:32px;background:#183153;color:white;font:18px sans-serif}button{padding:8px}article{margin-top:30px}</style>
            <h1>Chat fixture</h1><textarea placeholder="Paste prompt"></textarea>
            <button onclick="document.querySelector('article').hidden=false">Send</button>
            <article hidden data-message-author-role="assistant"><p>Equality before the law</p>
            <table><tr><th>Article</th><th>Right</th></tr>
            <tr><td>14</td><td><p>Equality</p></td></tr></table>
            <div>Part III</div></article>`,
            { headers: { 'Content-Type': 'text/html' } }
          )
    )
  })
  const open = async (url) => {
    const box = win.getByLabel('Study URL')
    await box.fill(url)
    await box.press('Enter')
    await win.getByText('Page opened').waitFor()
  }
  const screenshot = async (name) => {
    if (process.argv[2]) await win.screenshot({ path: path.join(process.argv[2], name + '.png') })
  }
  const click = (name) => win.getByRole('button', { name, exact: true }).click()
  await open('https://youtu.be/fixture0001')
  await win.getByText('@study', { exact: true }).waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.getURL()
    ),
    'https://www.youtube.com/watch?v=fixture0001'
  )
  await click('Check relevance')
  await win.getByText(/Allow this source/).waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.isAudioMuted()
    ),
    true
  )
  await screenshot('gate')
  await click('Allow channel')
  await win.getByText('Sources saved').waitFor()
  await click('Check relevance')
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]
      .contentView.children.at(-1)
      .webContents.executeJavaScriptInIsolatedWorld(1001, [
        {
          code: "const video=document.querySelector('video');let start=Date.now();Object.defineProperties(video,{currentTime:{get:()=>73+(Date.now()-start)/1000},paused:{value:false},readyState:{value:4}});true"
        }
      ])
  )
  await win.getByLabel('Syllabus node').selectOption({ index: 1 })
  await win.getByLabel('Question').fill('What does Article 14 protect?')
  await click('Ask AI')
  await win.getByText('Equality before the law', { exact: true }).waitFor()
  await win.getByLabel('Lecture note').fill('Article 14: equality before the law')
  await click('Save to vault')
  await win.getByText(/Saved at/).waitFor()
  const vault = path.join(userData, 'smoke-vault')
  const notes = readdirSync(vault).filter((file) => file.endsWith('.md'))
  assert.equal(notes.length, 1)
  const saved = readFileSync(path.join(vault, notes[0]), 'utf8')
  assert.ok(saved.includes('Article 14: equality before the law'))
  assert.ok(saved.includes('https://www.youtube.com/watch?v=fixture0001&t='))
  await win.getByText(/Watched: [1-9]/).waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.isAudioMuted()
    ),
    false
  )
  await screenshot('lecture')
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]
      .contentView.children.at(-1)
      .webContents.executeJavaScript("history.pushState(null,'','/watch?v=fixture0002')")
  )
  await win.getByText(/Playback is locked/).waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.isAudioMuted()
    ),
    true
  )
  await click('Close page')
  await win.getByLabel('Prompt').waitFor() // the desk of the page before is gone
  await open('https://www.youtube.com/watch?v=shorts00001')
  await click('Check relevance')
  await win.getByText(/may be a Short/).waitFor()
  await click('Close page')
  await open('https://chatgpt.com/')
  await win.getByLabel('Prompt').fill('Explain Article 14')
  await click('Copy prompt')
  await win.getByText('Copied. Paste and send in the page.', { exact: true }).waitFor()
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'Explain Article 14')
  await click('Capture')
  await win.getByText(/No visible reply/).waitFor()
  // Simulate the human pressing Send on the fixture, outside the application bridge.
  await app.evaluate(async ({ BrowserWindow }) => {
    const guest = BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents
    guest.focus()
    await guest.executeJavaScript("document.querySelector('textarea').focus()")
    guest.paste()
    const { x, y } = await guest.executeJavaScript(
      "document.querySelector('button').getBoundingClientRect().toJSON()"
    )
    for (const type of ['mouseDown', 'mouseUp']) {
      guest.sendInputEvent({
        type,
        x: Math.ceil(x) + 5,
        y: Math.ceil(y) + 5,
        button: 'left',
        clickCount: 1
      })
    }
  })
  await click('Capture')
  await win.getByText(/Captured. Review/).waitFor()
  assert.equal(
    await win.getByLabel('Captured Markdown').inputValue(),
    [
      'Equality before the law',
      '',
      '| Article | Right |',
      '| --- | --- |',
      '| 14 | Equality |',
      '',
      'Part III'
    ].join('\n')
  )
  await screenshot('assist')
} catch (error) {
  const win = app?.windows()[0]
  if (win) console.log((await win.locator('body').innerText()).slice(-900))
  throw error
} finally {
  try {
    await app?.close()
  } finally {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
  }
}
