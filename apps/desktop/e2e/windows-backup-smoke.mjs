// Two isolated source-app launches. Only the native chooser and confirmation are simulated.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')
const folder = mkdtempSync(path.join(tmpdir(), 'jarvis recovery '))
const archive = path.join(folder, 'study.zip')
const output = path.join(folder, 'recovered.db')

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- JavaScript smoke
async function run(profile, action) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      root,
      `--user-data-dir=${path.join(folder, profile)}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root
  })
  try {
    const win = await app.firstWindow()
    const deadline = Date.now() + 60000
    while (!(await win.evaluate(() => window.jarvis.status())).ready) {
      assert.ok(Date.now() < deadline, 'Sidecar failed to start')
      await win.waitForTimeout(250)
    }
    await win.click('nav[aria-label="Main"] a[href="#/settings"]')
    await app.evaluate(
      ({ dialog }, [zip, filePath]) => {
        dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath })
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [zip] })
      },
      [archive, profile === 'original' ? archive : output]
    )
    await action(win)
  } finally {
    await app.close()
  }
}

try {
  await run('original', async (win) => {
    await win.getByRole('button', { name: 'Export private study backup' }).click()
    await win.getByText('Backup saved', { exact: true }).waitFor()
    assert.equal(readFileSync(archive).toString('ascii', 0, 2), 'PK')
    console.log('PASS private ZIP export')
  })
  await run('fresh', async (win) => {
    const restore = win.getByRole('button', { name: 'Restore to a new database' })
    await restore.click()
    await win.getByText('New database restored').waitFor()
    const snapshot = readFileSync(output)
    assert.equal(snapshot.toString('ascii', 0, 15), 'SQLite format 3')
    if (process.argv[2]) await win.screenshot({ path: process.argv[2] })
    await restore.click()
    await win.getByText('Choose a new database filename', { exact: false }).waitFor()
    assert.deepEqual(readFileSync(output), snapshot)
    console.log('PASS fresh profile restore and byte-for-byte overwrite refusal')
  })
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
}
