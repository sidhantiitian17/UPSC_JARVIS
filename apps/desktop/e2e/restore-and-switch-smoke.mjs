/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// Full copy, restore, switch, failed switch and switch back in the built app, in a disposable profile.
// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-switch-smoke-'))
const profile = path.join(scratch, 'profile')
const vault = path.join(scratch, 'vault')
const pdf = path.join(scratch, 'Invented Council.pdf')
const zip = path.join(scratch, 'full.zip')
const restored = path.join(scratch, 'restored.db')
const FEED = 'jarvis.owner-lecture-feed.v1'
const inBackup = JSON.stringify([{ id: 'abcdefghijk', title: 'In the backup', topic: 'gs2' }])
const later = JSON.stringify([{ id: 'kjihgfedcba', title: 'Added later', topic: 'gs2' }])

function tinyPdf(line) {
  const body = `BT /F1 14 Tf 60 700 Td (${line}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

let app
let win
const call = (method, route, body) =>
  win.evaluate((request) => window.jarvis.api(request), { method, path: route, body })
const feed = () => win.evaluate((key) => localStorage.getItem(key), FEED)
const setFeed = (value) =>
  win.evaluate(([key, text]) => localStorage.setItem(key, text), [FEED, value])
const status = () => win.evaluate(() => window.jarvis.ext['study-profile'].status())
const inUse = async () => (await status()).databases.find((item) => item.inUse).id
const digest = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')

async function open() {
  app = await electron.launch({
    executablePath,
    cwd: root,
    args: [
      root,
      `--user-data-dir=${profile}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ]
  })
  win = await app.firstWindow()
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  // Native dialogs answer with the chosen paths; the restart is done by this script.
  await app.evaluate(
    ({ app: electronApp, dialog, BrowserWindow }, paths) => {
      dialog.showMessageBox = async () => ({ response: 1 })
      dialog.showSaveDialog = async (_window, options) => ({
        canceled: false,
        filePath: options.defaultPath.endsWith('.zip') ? paths.zip : paths.restored
      })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.zip] })
      electronApp.relaunch = () => undefined
      const window = BrowserWindow.getAllWindows()[0]
      window.isFocused = () => true
    },
    { zip, restored }
  )
  // The first renderer load can navigate while it is polled; a destroyed context means "not ready yet".
  const sidecarReady = () =>
    win.evaluate(() => window.jarvis.status()).then(
      (status) => status.ready,
      () => false
    )
  for (let i = 0; i < 240 && !(await sidecarReady()); i++)
    await new Promise((done) => setTimeout(done, 500))
  // applyLectures() reloads the renderer after a switch so the lecture list matches the database in use,
  // so wait until that reload has settled before asking the sidecar anything.
  let healthy = false
  for (let i = 0; i < 20 && !healthy; i++) {
    healthy = await call('GET', '/health').then(
      (response) => response.status === 200,
      async () => {
        await win.waitForLoadState('load').catch(() => undefined)
        await new Promise((done) => setTimeout(done, 500))
        return false
      }
    )
  }
  assert.ok(healthy, 'sidecar health after restart')
  await new Promise((done) => setTimeout(done, 1000))
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
}
async function privacy() {
  await win.getByRole('link', { name: 'Settings', exact: true }).click()
  await win.getByRole('list', { name: 'Study databases' }).waitFor()
}
/** Press something that restarts the app, wait until it has closed, and start it again. */
async function restartBy(button) {
  const closed = app.waitForEvent('close', { timeout: 60000 })
  await button.click()
  await closed
  await open()
}
const goals = async () => (await call('GET', '/settings')).body.focus_minutes

try {
  await mkdir(vault)
  await writeFile(path.join(vault, 'Note.md'), '# Invented note\n')
  await writeFile(pdf, tinyPdf('The river council met in the orchard.'))
  await open()
  assert.equal(
    (await call('PUT', '/settings', { vault_path: vault, focus_minutes: 35 })).status,
    200
  )
  assert.equal((await call('POST', '/library/documents', { path: pdf })).status, 200)
  await setFeed(inBackup)
  await privacy()
  await win.getByRole('button', { name: 'Show the size first' }).click()
  await win.getByText(/^PDFs: 1,/).waitFor()
  await win.getByText(/^Vault notes: 1,/).waitFor()
  await win.getByRole('button', { name: 'Save full copy' }).click()
  await win.getByText('Full copy saved').waitFor({ timeout: 60000 })
  console.log('PASS  sizes are shown first and the full copy is saved')

  // Work done after the copy belongs to the original database only.
  await setFeed(later)
  assert.equal((await call('PUT', '/settings', { focus_minutes: 50 })).status, 200)
  await win.getByRole('button', { name: 'Restore to a new database' }).click()
  await win.getByText('New database restored').waitFor({ timeout: 60000 })
  assert.equal(await goals(), 50)
  assert.ok(existsSync(path.join(scratch, 'restored-files', 'vault', 'Note.md')))
  console.log('PASS  the full copy is restored beside the active database')

  await restartBy(win.getByRole('button', { name: 'Use this database and restart' }))
  const first = await inUse()
  assert.match(first, /^p-/)
  assert.equal(await goals(), 35)
  assert.equal(await feed(), inBackup)
  const documents = (await call('GET', '/library/documents')).body
  assert.equal(documents.length, 1)
  const book = await call('GET', `/library/documents/${documents[0].id}/file`)
  assert.equal(book.status, 200)
  console.log(
    'PASS  after one confirmation the app runs on the restored database, book and lectures'
  )

  const original = path.join(profile, 'jarvis.db')
  const kept = await digest(original)
  await call('PUT', '/settings', { focus_minutes: 20 })
  assert.equal(await digest(original), kept)

  // Break a copy that is not in use, then try to switch to it: the app must come back by itself.
  await privacy()
  await restartBy(win.getByRole('button', { name: /Use the database/ }))
  assert.equal(await inUse(), 'original')
  assert.equal(await goals(), 50)
  assert.equal(await feed(), later)
  console.log('PASS  switching back shows the study and lectures of the original database')

  const broken = path.join(profile, 'profiles', first, 'jarvis.db')
  const good = await readFile(broken)
  for (const end of ['-wal', '-shm']) await rm(broken + end, { force: true })
  await writeFile(broken, Buffer.alloc(8192, 'x'))
  await privacy()
  await restartBy(win.getByRole('button', { name: /Use the database/ }))
  assert.equal(await inUse(), 'original')
  assert.equal((await status()).notice, 'failed')
  assert.equal(await goals(), 50)
  await privacy()
  await win.getByText(/did not start, so JARVIS opened/).waitFor()
  assert.equal((await readFile(broken)).length, 8192)
  console.log('PASS  a database that cannot start is left alone and the previous one opens')
  if (process.env.SMOKE_SHOT) {
    await win.getByText('Study database in use').scrollIntoViewIfNeeded()
    await win.screenshot({ path: process.env.SMOKE_SHOT })
  }

  await writeFile(broken, good)
  await restartBy(win.getByRole('button', { name: /Use the database/ }))
  assert.equal(await inUse(), first)
  assert.equal((await readdir(path.join(profile, 'profiles'))).length, 1)
  console.log('PASS  it can be used again once it is whole')
} finally {
  await app?.close().catch(() => undefined)
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined)
}
