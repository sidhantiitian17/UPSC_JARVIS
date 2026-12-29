/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-mock-smoke-'))
const profile = path.join(scratch, 'disposable-profile')
const csvPath = path.join(scratch, 'synthetic.csv')
const csv =
  'date,title,score,max_score\n2026-12-01,"Mock set, synthetic",8.5,10\n2026-12-02,Retest,-2,10\n'
await writeFile(csvPath, csv)
let app

async function launch() {
  app = await electron.launch({
    executablePath,
    cwd: root,
    args: [
      root,
      `--user-data-dir=${profile}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ]
  })
  const win = await app.firstWindow()
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  return win
}

async function insights(win) {
  await win.getByRole('link', { name: 'Insights', exact: true }).click()
  return win.getByRole('region', { name: 'External mock results' })
}

try {
  let win = await launch()
  let card = await insights(win)
  await card.getByLabel('Choose CSV').setInputFiles(csvPath)
  const preview = card.getByRole('table', { name: 'Results to review' })
  await preview.getByText('8.50 / 10.00', { exact: true }).waitFor()
  await preview.getByText('-2.00 / 10.00', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Show saved results' }).click()
  await card.getByText('No external results saved.').waitFor()
  console.log('PASS  real file input and backend preview, before save ledger empty')

  await card.getByRole('button', { name: 'Save reviewed results' }).click()
  await card.getByText('Saved 2 results. Skipped 0 duplicates.').waitFor()
  await card
    .getByRole('table', { name: 'Saved external practice results' })
    .getByText('Retest')
    .waitFor()
  await card.getByLabel('Choose CSV').setInputFiles(csvPath)
  await preview.waitFor()
  await card.getByRole('button', { name: 'Save reviewed results' }).click()
  await card.getByText('Saved 0 results. Skipped 2 duplicates.').waitFor()
  console.log('PASS  explicit save and deduplicated reimport')
  await app.close()
  app = undefined

  win = await launch()
  card = await insights(win)
  await card.getByRole('button', { name: 'Show saved results' }).click()
  await card
    .getByRole('table', { name: 'Saved external practice results' })
    .getByText('Mock set, synthetic')
    .waitFor()
  console.log('PASS  saved local ledger survives a full restart')

  await win.getByRole('link', { name: 'Settings', exact: true }).click()
  const remove = win.getByRole('button', { name: 'Delete External mock results' })
  await remove.click()
  const dialog = win.getByRole('alertdialog', { name: 'Delete External mock results?' })
  await dialog.getByText('Delete External mock results? 2 items will be removed.').waitFor()
  await dialog.getByRole('button', { name: 'Keep my data' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await remove.click()
  await dialog.getByText('Delete External mock results? 2 items will be removed.').waitFor()
  console.log('PASS  privacy summary counts only saved records and cancel preserves both')
  await dialog.getByRole('button', { name: 'Delete permanently' }).click()
  await dialog.waitFor({ state: 'hidden' })
  card = await insights(win)
  await card.getByRole('button', { name: 'Show saved results' }).click()
  await card.getByText('No external results saved.').waitFor()
  assert.equal(await readFile(csvPath, 'utf8'), csv)
  console.log('PASS  scoped removal clears synthetic ledger and leaves original file unchanged')
} finally {
  try {
    if (app) await app.close()
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
