/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// Real PDF.js text layer against the real PDFium index, in a disposable profile with an invented PDF.
// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-marks-smoke-'))
const vault = path.join(scratch, 'vault')
const pdf = path.join(scratch, 'Invented Council.pdf')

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

await mkdir(vault)
await writeFile(
  pdf,
  tinyPdf([
    'The river council met in the orchard.',
    'The river council voted on pur-',
    'ple tokens.'
  ])
)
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
  assert.equal((await call('PUT', '/settings', { vault_path: vault })).status, 200)
  const added = await call('POST', '/library/documents', { path: pdf })
  assert.equal(added.status, 200)
  await win.getByRole('link', { name: 'Study', exact: true }).click()
  await win.getByRole('button', { name: 'Open Invented Council', exact: true }).click()
  await win.getByText(/^Not enough data/).waitFor()
  console.log('PASS  an unmapped range says not enough data')

  // Drag from "council" on the second line to the end of "purple" on the third.
  await win.locator('.textLayer span', { hasText: 'ple tokens' }).waitFor()
  const points = await win.evaluate(() => {
    const at = (text, word, end) => {
      const span = Array.from(document.querySelectorAll('.textLayer span')).find((s) =>
        s.textContent.includes(text)
      )
      const range = document.createRange()
      const start = span.textContent.indexOf(word)
      range.setStart(span.firstChild, start)
      range.setEnd(span.firstChild, start + word.length)
      const box = range.getBoundingClientRect()
      return { x: end ? box.right - 1 : box.left + 1, y: box.top + box.height / 2 }
    }
    return [at('voted', 'council', false), at('ple tokens', 'ple', true)]
  })
  await win.mouse.move(points[0].x, points[0].y)
  await win.mouse.down()
  await win.mouse.move(points[1].x, points[1].y, { steps: 12 })
  await win.mouse.up()
  await win.getByLabel('Note (optional)').fill('Who voted?')
  await win.getByRole('button', { name: 'Highlight', exact: true }).click()
  await win.getByTestId('highlight-rect').first().waitFor()
  const geometry = () =>
    win.evaluate(() => {
      const box = (node) => node.getBoundingClientRect()
      const spans = Array.from(document.querySelectorAll('.textLayer span'), box)
      const marks = Array.from(document.querySelectorAll('[data-testid="highlight-rect"]'), box)
      return {
        count: marks.length,
        onText: marks.every((m) =>
          spans.some(
            (s) => Math.abs(s.top - m.top) < 3 && m.left >= s.left - 2 && m.right <= s.right + 2
          )
        ),
        width: box(document.querySelector('[data-testid="page-stage"]')).width
      }
    })
  const first = await geometry()
  assert.ok(first.count === 2 && first.onText, JSON.stringify(first))
  console.log('PASS  a mouse selection over a hyphenated line break is drawn on its two lines')

  await win.getByRole('button', { name: 'Zoom in' }).click()
  await win.waitForFunction(
    (old) =>
      Math.abs(
        document.querySelector('[data-testid="page-stage"]').getBoundingClientRect().width - old
      ) > 1 && document.querySelector('[data-testid="highlight-rect"]'),
    first.width
  )
  const zoomed = await geometry()
  assert.ok(zoomed.count === 2 && zoomed.onText, JSON.stringify(zoomed))
  console.log('PASS  zooming draws the highlight again on the same words')

  const folder = path.join(vault, 'JARVIS', 'Highlights')
  const [name] = await readdir(folder)
  const note = await readFile(path.join(folder, name), 'utf8')
  assert.match(note, /### Page 1/)
  assert.match(note, /> council voted on purple$/m)
  assert.match(note, /Note: Who voted\?/)
  console.log('PASS  the quote and its note are in the vault')

  await win.getByText(/^Time in this book: \d+ s on 1 page/).waitFor({ timeout: 25000 })
  console.log('PASS  reading time appears on the page strip')
  if (process.env.SMOKE_SCREENSHOT) await win.screenshot({ path: process.env.SMOKE_SCREENSHOT })
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
