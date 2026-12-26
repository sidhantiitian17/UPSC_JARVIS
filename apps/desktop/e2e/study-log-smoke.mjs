/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// One real short session with a pause, then its log row, CSV file and new topic, in a disposable profile.
// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-study-log-smoke-'))
const pdf = path.join(scratch, 'Invented Council.pdf')
const saved = path.join(scratch, 'log.csv')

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

await writeFile(pdf, tinyPdf(['The river council met in the orchard.', 'It voted on tokens.']))
let app
try {
  app = await electron.launch({
    executablePath,
    cwd: root,
    args: [
      root,
      `--user-data-dir=${path.join(scratch, 'profile')}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ]
  })
  const win = await app.firstWindow()
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  const call = (method, route, body) =>
    win.evaluate((request) => window.jarvis.api(request), { method, path: route, body })
  for (let i = 0; i < 60 && (await call('GET', '/health')).status !== 200; i++)
    await new Promise((done) => setTimeout(done, 500))
  const added = await call('POST', '/library/documents', { path: pdf })
  assert.equal(added.status, 200)
  await win.getByRole('link', { name: 'Study', exact: true }).click()
  await win.getByRole('button', { name: 'Open Invented Council', exact: true }).click()
  await win.getByRole('button', { name: 'Set start bookmark at paragraph 1' }).click()
  await win
    .getByRole('button', { name: /^Pause/ })
    .first()
    .click()
  await new Promise((done) => setTimeout(done, 2500))
  await win.getByRole('button', { name: 'Set end bookmark at paragraph 1' }).click()
  let row
  for (let i = 0; i < 60 && row?.result !== 'gate_waiting'; i++) {
    row = (await call('GET', '/sessions')).body.sessions[0]
    await new Promise((done) => setTimeout(done, 500))
  }
  assert.equal(row.quality.status, 'too_short')
  assert.equal(row.quality.pauses.user_count, 1)
  assert.ok(row.quality.pauses.user_seconds >= 2, JSON.stringify(row.quality))
  console.log('PASS  a real pause is saved with the end bookmark')

  assert.equal(
    (await call('POST', `/sessions/${row.id}/gate/skip`, { penalty: false })).status,
    200
  )
  await win.reload()
  await win.getByRole('link', { name: 'Study', exact: true }).click()
  await win.getByRole('button', { name: 'Show study log' }).click()
  const table = win.getByRole('table', { name: 'Study sessions, newest first' })
  await table.getByText('Gate skipped').waitFor()
  await table.getByText('Too short to score').waitFor()
  console.log('PASS  the log shows the session with its result and quality')

  await table.getByRole('button', { name: /^Change topics/ }).click()
  await win.getByLabel('Find a topic').fill('federal')
  const topic = win.locator('section[aria-label^="Topics of"] li').last()
  await topic.getByRole('checkbox').check()
  await win.getByRole('button', { name: 'Save topics' }).click()
  await win.getByLabel('Find a topic').waitFor({ state: 'detached' })
  const tagged = (await call('GET', '/sessions')).body.sessions[0].topics
  assert.ok(tagged.length > 0)
  await table.getByText(tagged[0].title).waitFor()
  console.log('PASS  a finished session gets a new topic')

  await app.evaluate(({ session }, file) => {
    session.defaultSession.once('will-download', (_event, item) => {
      item.setSavePath(file)
      item.once('done', (_done, state) => (globalThis.studyLogDownload = state))
    })
  }, saved)
  await win.getByRole('button', { name: 'Export CSV' }).click()
  await win.getByText(/^The file has 1 sessions?\./).waitFor()
  let state
  for (let i = 0; i < 40 && !state; i++) {
    state = await app.evaluate(() => globalThis.studyLogDownload)
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.equal(state, 'completed')
  const csv = await readFile(saved, 'utf8')
  assert.match(csv, /^\ufeffdate,start time,book,/)
  assert.match(csv, /Invented Council,1,1,/)
  console.log('PASS  the CSV file is written with the session')
  if (process.env.SMOKE_SCREENSHOT) await win.screenshot({ path: process.env.SMOKE_SCREENSHOT })
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
