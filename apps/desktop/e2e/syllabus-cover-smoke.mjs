/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
// Real window, real sidecar and the shipped syllabus, with made-up study records. No AI and no network.
// Build first, then from apps/sidecar: uv run xvfb-run -a node ../desktop/e2e/syllabus-cover-smoke.mjs [folder]
// The optional folder receives pictures.
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const profile = await mkdtemp(path.join(tmpdir(), 'jarvis-cover-'))
const shots = process.argv[2]
let app

async function launch() {
  app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    cwd: root,
    env: {
      ...process.env,
      JARVIS_DATA_DIR: profile,
      JARVIS_SIDECAR_BIN: path.join(root, 'e2e', 'syllabus_cover_fixture.py')
    },
    args: [
      root,
      `--user-data-dir=${profile}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ]
  })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 1400))
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  await win.getByRole('link', { name: 'Syllabus', exact: true }).click()
  const card = win.getByRole('region', { name: 'How much of the syllabus is covered' })
  await card.waitFor({ timeout: 40000 })
  return { win, card }
}
const cover = (win) =>
  win.evaluate(async () => {
    const r = await window.jarvis.api({ method: 'GET', path: '/coverage/microthemes' })
    return Object.fromEntries(r.body.nodes.map((n) => [n.id, n]))
  })
const shot = (what, name) =>
  shots ? what.screenshot({ path: path.join(shots, `${name}.png`) }) : undefined

try {
  let { win, card } = await launch()
  let nodes = await cover(win)
  assert.equal(Object.values(nodes).filter((n) => n.line).length, 174)
  assert.equal(nodes['gs1.geography.p1.geomorphology.interior'].status, 'covered')
  assert.equal(nodes['gs1.geography.p1.geomorphology.landforms'].status, 'started')
  assert.equal(Object.values(nodes).filter((n) => n.reviewed).length, 0)
  await card.getByText(/7 covered, 6 started and \d+ untouched/).waitFor()
  await card.getByText('Sociology Paper II', { exact: false }).first().waitFor()
  await card.hover({ position: { x: 300, y: 5 } })
  await shot(card, '1-all-papers')
  console.log('PASS  nine papers and what is covered, started and untouched')

  await card.getByRole('button', { name: 'Open GS Paper I', exact: true }).click()
  await card.getByText('Salient features of world’s physical geography.', { exact: false }).click()
  await card.getByText("Earth's interior and rocks").waitFor()
  await win.evaluate(() =>
    [...document.querySelectorAll('details[open]')].at(-1)?.scrollIntoView({ block: 'start' })
  )
  await shot(win, '2-one-line')
  await card.getByLabel('Show').selectOption('untouched')
  assert.equal(await card.getByText("Earth's interior and rocks").count(), 0)
  await card.getByText('Ocean currents and their effects').waitFor()
  console.log('PASS  one line opens to its microthemes, and "only untouched" hides the rest')

  await card.getByRole('button', { name: /Quick review: 174 lines left/ }).click()
  const review = win.getByRole('region', { name: 'Quick review of the microthemes' })
  await review.getByLabel('Paper').selectOption({ label: 'GS Paper III' })
  await review
    .getByText(/issues relating to planning/)
    .first()
    .waitFor()
  await shot(review, '3-quick-review')
  const listed = await review
    .getByRole('list', { name: 'Items this marks' })
    .getByRole('listitem')
    .count()
  await review.getByRole('button', { name: `Looks right, next (${listed})` }).click()
  await review.getByText(`${listed} items marked as reviewed.`).waitFor()
  await review.getByText('Inclusive growth and issues arising from it.').first().waitFor()
  nodes = await cover(win)
  assert.equal(Object.values(nodes).filter((n) => n.reviewed).length, listed)
  assert.ok(nodes['gs3.economy.p1.planning.niti'].reviewed && !nodes['gs3.economy.p2'].reviewed)
  await review.getByRole('button', { name: 'Back to coverage' }).click()
  await card.getByRole('button', { name: /Quick review: 173 lines left/ }).waitFor()
  await win.getByText(`You have reviewed ${listed} of`, { exact: false }).waitFor()
  await app.close()
  console.log('PASS  one line reviewed: exactly the listed items, and the screen follows')

  ;({ win, card } = await launch())
  nodes = await cover(win)
  assert.equal(Object.values(nodes).filter((n) => n.reviewed).length, listed)
  console.log('PASS  the review is still there after a restart')
} finally {
  await app?.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
