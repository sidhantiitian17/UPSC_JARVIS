/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// Browse the packaged topper index, keep one copy, add its PDF and put a practice answer beside it.
// Works offline in a disposable profile. No publisher or index site is contacted.
// SMOKE_TOPPER_INDEX=<folder with source.json, copies.csv, toppers.csv, questions.sqlite> adds question search.
// A trailing backslash would break the launch arguments on Windows.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-topper-answers-smoke-'))
const profile = path.join(scratch, 'profile')
const pdf = path.join(scratch, 'downloaded (1).pdf')
const PROMPT = 'Discuss the role of cooperative federalism in resolving inter-State water disputes.'

function tinyPdf(lines) {
  const body = `BT /F1 14 Tf 20 TL 60 700 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`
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

const shot = async (win, name) => {
  if (process.env.SMOKE_SCREENSHOTS)
    await win.screenshot({ path: path.join(process.env.SMOKE_SCREENSHOTS, `${name}.png`) })
}

await writeFile(pdf, tinyPdf(['Invented topper copy.', 'Councils bring States to one table.']))
let app
try {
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
  const call = (method, route, body) =>
    win.evaluate((request) => window.jarvis.api(request), { method, path: route, body })
  for (let i = 0; i < 120 && (await call('GET', '/health')).status !== 200; i++)
    await win.waitForTimeout(500)
  if (process.env.SMOKE_TOPPER_INDEX) {
    const data = path.join(process.env.SMOKE_DATA_DIR ?? profile, 'topper-answers')
    await mkdir(data, { recursive: true })
    await cp(process.env.SMOKE_TOPPER_INDEX, path.join(data, 'index-smoke'), { recursive: true })
    await writeFile(path.join(data, 'current.json'), JSON.stringify({ folder: 'index-smoke' }))
  }
  await app.evaluate(({ dialog, shell }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    globalThis.opened = []
    shell.openExternal = async (url) => void globalThis.opened.push(url)
  }, pdf)
  const started = await call('POST', '/mains/attempts', { prompt: PROMPT, marks: 10 })
  assert.equal(started.status, 201, JSON.stringify(started.body))
  const submitted = await call('POST', `/mains/attempts/${started.body.id}/submit`, {
    revision: started.body.revision,
    answer: 'Inter-State councils let States settle water disputes by talking first.'
  })
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body))

  await win.getByRole('link', { name: 'Mains', exact: true }).click()
  await win.getByRole('button', { name: "Open topper's answers" }).click()
  await win.getByText(/not the answer booklets from the UPSC exam/).waitFor({ timeout: 20000 })
  const panel = win.getByRole('tabpanel', { name: 'Toppers', exact: true })
  await panel.getByLabel('Year').selectOption('2024')
  await panel.getByLabel('Rank').selectOption('10')
  await panel.getByRole('button', { name: 'Search', exact: true }).click()
  const first = panel.getByRole('listitem', { name: /, AIR 1, CSE 2024$/ })
  await first.waitFor()
  await first.getByText("Matches UPSC's list.").waitFor()
  await first.scrollIntoViewIfNeeded()
  await shot(win, 'browse')
  console.log('PASS  the packaged index shows the 2024 rank 1 with the rank note')

  await first.getByRole('button', { name: /^Show copies of/ }).click()
  await first.getByText(/written \d+ · interview \d+ · total \d+/).waitFor()
  await first
    .getByRole('link', { name: /^Open at|^Try the link/ })
    .first()
    .click()
  let opened = []
  for (let i = 0; i < 20 && !opened.length; i++) {
    opened = await app.evaluate(() => globalThis.opened)
    await win.waitForTimeout(100)
  }
  assert.match(opened[0], /^https:\/\//)
  console.log('PASS  a copy opens at its publisher, outside the app')
  await first
    .getByRole('button', { name: /^Save to my copies/ })
    .first()
    .click()
  await first
    .getByRole('button', { name: /^Saved/ })
    .first()
    .waitFor()
  await shot(win, 'copies')

  await win.getByRole('tab', { name: 'My copies' }).click()
  await win.getByRole('button', { name: /^Add the PDF I downloaded/ }).click()
  await win.getByRole('button', { name: /^Compare with my answer/ }).click({ timeout: 20000 })
  await win.getByLabel('Your submitted answer').selectOption({ index: 1 })
  await win.getByText('Inter-State councils let States settle').waitFor()
  await win.getByText('Page 1 of 1').waitFor()
  await win.locator('.textLayer').getByText('Councils bring States to one table.').waitFor()
  await win.getByText('Page 1 of 1').scrollIntoViewIfNeeded()
  await shot(win, 'compare')
  const library = JSON.stringify((await call('GET', '/library/documents')).body)
  assert.match(library, /AIR 1/)
  assert.doesNotMatch(library, /downloaded \(1\)/)
  console.log('PASS  a downloaded PDF is filed by topper and rank, and stands beside my answer')

  await win.getByRole('tab', { name: 'By question' }).click()
  if (process.env.SMOKE_TOPPER_INDEX) {
    await win.getByLabel('A question you practised').selectOption({ index: 1 })
    await win.getByRole('button', { name: 'Find topper answers' }).click()
    await win.getByRole('article').first().waitFor()
    await win.getByRole('article').first().scrollIntoViewIfNeeded()
    await shot(win, 'question')
    console.log('PASS  a practised question finds topper answers')
  } else {
    await win.getByRole('button', { name: /^Get question search/ }).waitFor()
    console.log('PASS  question search is offered, not fetched unasked')
  }
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
