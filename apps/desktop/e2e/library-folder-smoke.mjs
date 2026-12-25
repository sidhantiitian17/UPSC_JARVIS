/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
// Synthetic proof in the built app with a disposable profile: first steps, background import from the
// library folder, a search result that opens its page, and removal. Build first. Not a Windows sign-off.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

function pdf(pages) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  pages.forEach((text, i) => {
    const body = `BT /F1 12 Tf 50 740 Td (${text}) Tj ET`
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`
    )
  })
  let out = '%PDF-1.4\n'
  const offsets = objs.map((o, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return String(at).padStart(10, '0')
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join('')}`
  return `${out}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = mkdtempSync(path.join(tmpdir(), 'jarvis-folder-smoke-'))
const folder = path.join(work, 'books')
mkdirSync(folder)
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [
    root,
    `--user-data-dir=${path.join(work, 'profile')}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60_000)
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })
  }, folder)
  const steps = win.getByRole('region', { name: 'First steps' })
  await steps.getByRole('button', { name: 'Choose folder' }).click()
  await steps.getByRole('button', { name: 'Next' }).click()
  await steps.getByRole('button', { name: 'Skip this step' }).click()
  await steps.getByLabel('Exam date').fill('2028-05-28')
  await steps.getByRole('button', { name: 'Save date' }).click()
  await steps.getByRole('button', { name: 'Next' }).click()
  await steps.getByRole('button', { name: 'Finish' }).click()
  await steps.waitFor({ state: 'detached' })
  console.log('PASS first steps saved a folder and a date, skipped the vault, and closed')

  // Written while the Today screen is open: the engine watches, not the Study screen.
  const file = path.join(folder, 'Polity basics.pdf')
  writeFileSync(
    file,
    pdf([
      'The Constitution describes India as a Union of States in its first article.',
      'Article 14 guarantees equality before law to every person in the country.'
    ])
  )
  writeFileSync(path.join(folder, 'broken.pdf'), '%PDF-1.4 nothing here')
  await win.getByRole('link', { name: 'Study', exact: true }).click()
  const open = win.getByRole('button', { name: 'Open Polity basics', exact: true })
  await open.waitFor()
  const files = win.getByRole('list', { name: 'Files in the library folder' })
  await files.getByText('Failed', { exact: true }).waitFor()
  assert.equal(await files.getByRole('listitem').count(), 2)
  console.log('PASS a copied PDF was imported by itself and a damaged one is listed as failed')

  await win.getByRole('searchbox', { name: 'Search library' }).fill('equality')
  await win.keyboard.press('Enter')
  await win.getByRole('button', { name: 'Open Polity basics at page 2' }).click()
  const page = win.getByRole('spinbutton', { name: 'Page number' })
  await page.waitFor()
  // The number is set when the PDF has opened.
  await win.waitForFunction(
    () => document.querySelector('input[aria-label="Page number"]')?.value === '2'
  )
  await win.waitForTimeout(500)
  assert.equal(await page.inputValue(), '2')
  await win.getByRole('button', { name: /back to library/i }).click()
  console.log('PASS a search result opened its page')

  await win.getByRole('button', { name: 'Remove Polity basics' }).click()
  const panel = win.getByRole('group', { name: 'Remove Polity basics' })
  await panel.getByText(/Searchable paragraphs/).waitFor()
  await panel.getByRole('checkbox').check()
  await panel.getByRole('button', { name: 'Remove book' }).click()
  await open.waitFor({ state: 'detached' })
  assert(existsSync(file))
  await win.getByRole('button', { name: /Check now/ }).click()
  await files.getByText('Removed by you').waitFor()
  await win.waitForTimeout(6000)
  assert.equal(await open.count(), 0)
  console.log('PASS a removed book stays removed and its PDF stays on disk')
} finally {
  await app.close()
  rmSync(work, { recursive: true, force: true })
}
