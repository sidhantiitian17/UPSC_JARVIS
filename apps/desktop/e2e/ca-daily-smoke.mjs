/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// The daily digest, quiz and reading window in the built app: invented headlines, no publisher, no model.
// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-ca-daily-'))
const titles = [
  'Supreme Court asks for replies on 14 fictional river petitions',
  'Fictional cyclone warning covers 32 coastal districts in the east',
  'Fictional green hydrogen plant to make 90 tonnes in its first year',
  'Fictional tiger reserve adds 250 square kilometres of forest land',
  'Minister opens a fictional town library with 700 new books'
]
const item = (title, n, source = 'PRID') =>
  `<item><title>${title}</title><link>https://www.pib.gov.in/PressReleasePage.aspx?${source}=${n}</link>` +
  `<pubDate>Wed, 23 Dec 2026 1${n}:00:00 +0000</pubDate></item>`
const xml =
  '<rss version="2.0"><channel>' +
  titles.map((title, n) => item(title, n)).join('') +
  item(`${titles[0]} this week`, 7) +
  '</channel></rss>'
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
  const saved = await call('POST', '/current-affairs/import/pib-press-releases', { xml })
  assert.equal(saved.body.inserted, 6)

  await win.getByRole('link', { name: 'Current Affairs', exact: true }).click()
  const digest = win.getByRole('region', { name: '35-minute digest' })
  await digest.getByText('5 stories from 6 headlines', { exact: false }).waitFor()
  await digest.getByText('1 similar headline merged', { exact: false }).waitFor()
  await digest.getByRole('region', { name: 'Polity & Governance' }).waitFor()
  await digest.locator('mark', { hasText: 'Supreme Court' }).first().waitFor()
  assert.equal(await digest.getByRole('link', { name: titles[4] }).count(), 0)
  await digest.getByRole('button', { name: /^Show all/ }).click()
  await digest.getByRole('link', { name: titles[4] }).waitFor()
  console.log('PASS  brief first, near-duplicate merged, show all')

  for (const summary of await digest.locator('li > details > summary').all()) await summary.click()
  const accept = digest.getByRole('button', { name: /^Accept topic/ }).first()
  if (await accept.count()) {
    await accept.click()
    await digest.getByText(/Read this static topic first/).waitFor()
    console.log('PASS  accepted topic asks for static reading first')
  }

  await digest.getByText('Paste an article you are reading').click()
  await digest.getByLabel('Article link').fill('https://www.thehindu.com/news/fictional.ece')
  await digest
    .getByLabel('Article text')
    .fill(
      'Fictional river board to dig wells\n\nThe Fictional River Board will spend Rs 90 crore on wells in 14 districts. The plan does not cover the coast.'
    )
  await digest.getByRole('button', { name: 'Make snapshot' }).click()
  await digest.getByText('The Hindu · Pasted by you').waitFor()
  await digest.locator('mark', { hasText: 'Rs 90 crore' }).first().waitFor()
  console.log('PASS  pasted article becomes a highlighted snapshot without AI')

  await digest.getByRole('button', { name: 'Improve with AI' }).click()
  await digest.getByText(/No AI model|only use a model on this computer/).waitFor()
  assert.equal((await call('GET', '/current-affairs/daily')).body.ai_pending, 5)
  console.log('PASS  no model: the rules stay and the reason is shown')

  await digest.getByRole('button', { name: 'Start quiz', exact: true }).click()
  await digest.getByRole('radio').first().check()
  await digest.getByRole('button', { name: /^Submit 1 of/ }).click()
  await digest.getByText(/^Practice score:/).waitFor()
  const quote = await digest.locator('blockquote').first().textContent()
  assert.ok(titles.some((title) => title === quote || `${title} this week` === quote))
  console.log('PASS  quiz shows the exact saved headline after submitting')

  await win.getByRole('button', { name: 'Start 35-minute reading' }).click()
  const reading = win.getByRole('region', { name: 'Local reading window' })
  await reading.getByRole('button', { name: /^Show all \(1 less relevant\)$/ }).click()
  await reading.getByRole('link', { name: titles[4] }).waitFor()
  console.log('PASS  reading window keeps the less relevant headline behind Show all')
  if (process.env.SHOT) {
    await digest.screenshot({ path: process.env.SHOT })
  }
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
