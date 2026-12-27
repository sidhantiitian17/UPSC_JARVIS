/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone built-app smoke */
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

// Five invented books of one subject in a disposable profile: real index, real PDF.js pages, no AI.
// No trailing separator: on Windows "…\\desktop\\" would escape the closing quote in the spawned command line.
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '')
const executablePath = createRequire(import.meta.url)('electron')
const scratch = await mkdtemp(path.join(tmpdir(), 'jarvis-subject-smoke-'))
const shots = process.env.SMOKE_SCREENSHOT_DIR

// Each topic is told in three ways, so that no two books share their sentences.
const TOPICS = {
  money: [
    'Money Bills',
    'A money bill deals only with taxes, borrowing and the Consolidated Fund. It begins in the Lok Sabha and needs the prior recommendation of the President. The Speaker certifies whether a bill is a money bill, and that decision is final.\nThe Rajya Sabha can neither reject nor amend a money bill. It may recommend changes and must return the bill within fourteen days.',
    'How Finance Passes Through the Two Houses\nOrdinary laws need the consent of both Houses, but a money bill is different. The Speaker decides the question of its nature. The upper House can only delay the money bill for fourteen days, and the Lok Sabha is free to ignore its recommendations.\nTaxation and withdrawals from the Consolidated Fund are the usual subjects.',
    'Financial Legislation\nWhy does the Lok Sabha control the purse? Because a money bill can be introduced only there. The Speaker endorses a certificate on every money bill before it travels to the Rajya Sabha, which returns it in fourteen days with or without advice.'
  ],
  emergency: [
    'Emergency Provisions',
    'The President may proclaim a national emergency on the ground of war, external aggression or armed rebellion. The Union Cabinet must advise it in writing. Both Houses approve the proclamation within one month by a special majority.\nOnce approved, the emergency continues for six months at a time.',
    'When Normal Rules Pause\nWar, aggression from outside or armed rebellion can justify a proclamation of national emergency. Parliament approves the proclamation within a month, and renews the emergency every six months. The federal balance then tilts to the Union.',
    'National Emergency\nA written decision of the Cabinet comes before the proclamation of emergency. The grounds are war, external aggression and armed rebellion. The Lok Sabha can later disapprove the emergency by a simple majority.'
  ],
  court: [
    'The Supreme Court',
    'The Supreme Court has original, appellate and advisory jurisdiction. Its judges are appointed on the advice of the collegium. Through judicial review the court protects the basic structure of the Constitution.\nDisputes between the Union and the states come straight to its original jurisdiction.',
    'Guardian of the Constitution\nJudicial review lets the Supreme Court strike down laws that damage the basic structure. A collegium of senior judges recommends new judges. Appeals reach the court from the High Courts, and the President may seek its advisory opinion.',
    'Judiciary at the Top\nThe collegium, judicial review and three kinds of jurisdiction explain the Supreme Court. Original jurisdiction covers disputes between states, appellate jurisdiction covers High Court judgments.'
  ],
  village: [
    'Panchayati Raj',
    'The seventy-third amendment gave constitutional status to panchayats. The gram sabha is the assembly of all voters of a village. One third of the seats are reserved for women, and a state finance commission reviews the money of the panchayats.',
    'Democracy in the Village\nThree tiers of panchayats serve the village, the block and the district. The gram sabha approves plans and checks accounts. Seats are reserved for women and for scheduled castes and tribes.',
    'Local Self Government\nA gram sabha meets at least twice a year. Panchayats collect small taxes, receive grants from the state finance commission, and hold elections every five years.'
  ],
  rights: [
    'Fundamental Rights',
    'Fundamental rights include equality, freedom, protection from exploitation, freedom of religion, and the right to constitutional remedies. Courts enforce these rights through writs such as habeas corpus and mandamus.',
    'Rights a Court Will Protect\nHabeas corpus frees a person from unlawful detention; mandamus commands an authority to do its duty. Such writs turn equality, liberty and freedom of religion from promises into fundamental rights.',
    'Writs and Rights\nThe right to constitutional remedies is itself a fundamental right. Writs of habeas corpus, mandamus, prohibition, certiorari and quo warranto protect the citizen.'
  ],
  governor: [
    'The Governor',
    'The Governor is the constitutional head of a state and is appointed by the President. The Governor acts on the advice of the council of ministers, but may reserve a state bill for the President and may use discretion when no party has a majority.',
    'Head of the State Executive\nAppointed by the President, the Governor swears in the chief minister and may send a report when the state government fails. Discretion of the Governor is widest after an unclear election.',
    'Raj Bhavan and the Ministry\nThe Governor summons the state legislature, reserves some bills for the President, and holds office during the pleasure of the President.'
  ]
}
const BOOKS = [
  ['Polity Foundation', 1, ['rights', 'court', 'money', 'emergency', 'governor', 'village']],
  ['Constitution Explained', 2, ['village', 'rights', 'emergency', 'court', 'governor', 'money']],
  ['Governance Notes', 3, ['governor', 'money', 'village', 'court', 'rights', 'emergency']],
  ['Indian Government Reader', 2, ['money', 'governor', 'court', 'rights', 'village', 'emergency']],
  ['Village and Rights Primer', 3, ['village', 'rights', 'court']]
]

function wrap(text, width) {
  const lines = ['']
  for (const word of text.split(' '))
    if (`${lines.at(-1)} ${word}`.length > width) lines.push(word)
    else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim()
  return lines
}

function bookPdf(title, way, topics) {
  const page = (topic, n) => {
    const told = TOPICS[topic]
    const [heading, ...body] = way === 1 ? [told[0], ...told[1].split('\n')] : told[way].split('\n')
    // A blank gap above the text, so that opening at the paragraph needs a scroll.
    const lines = body.flatMap((part) => [...wrap(part, 62), ''])
    return [
      `BT /F1 10 Tf 60 750 Td (${title}) Tj ET`,
      `BT /F2 22 Tf 60 520 Td (${heading}) Tj ET`,
      `BT /F1 15 Tf 23 TL 60 480 Td ${lines.map((line) => `(${line}) Tj T*`).join(' ')} ET`,
      `BT /F1 10 Tf 300 40 Td (${n}) Tj ET`
    ].join('\n')
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${topics.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${topics.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>',
    ...topics.flatMap((topic, i) => {
      const stream = page(topic, i + 1)
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${6 + i * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
      ]
    })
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
  await win.setViewportSize({ width: 1366, height: 768 })
  await win.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 20000 })
  const call = (method, route, body) =>
    win.evaluate((request) => window.jarvis.api(request), { method, path: route, body })
  for (let i = 0; i < 60 && (await call('GET', '/health')).status !== 200; i++)
    await new Promise((done) => setTimeout(done, 500))
  for (const [title, way, topics] of BOOKS) {
    const pdf = path.join(scratch, `${title}.pdf`)
    await writeFile(pdf, bookPdf(title, way, topics), 'latin1')
    assert.equal((await call('POST', '/library/documents', { path: pdf })).status, 200)
  }
  if (shots) await mkdir(shots, { recursive: true })
  const shot = async (name) => shots && win.screenshot({ path: path.join(shots, `${name}.png`) })
  const heading = (title) => win.getByRole('heading', { name: title, level: 1 }).waitFor()
  const pageNow = () => win.getByLabel('Page number').inputValue()
  const showBooks = () => win.getByRole('button', { name: 'Other books' }).click()
  const row = (name) =>
    win.getByRole('group', { name: 'Same topic in the other books' }).getByRole('button', { name })

  await win.getByRole('link', { name: 'Study', exact: true }).click()
  await win.getByRole('button', { name: 'Add a subject' }).click()
  await win.getByLabel('Subject', { exact: true }).fill('Polity')
  const choices = win.getByRole('group', { name: 'Choose the main books of this subject' })
  for (const [title] of BOOKS) await choices.getByRole('checkbox', { name: title }).check()
  await win.getByRole('button', { name: 'Save books' }).click()
  await win.getByRole('button', { name: 'Change books of Polity' }).waitFor()
  await shot('1-subject')
  console.log('PASS  five books are kept as one subject')

  await win.getByRole('button', { name: 'Open Polity Foundation', exact: true }).click()
  await heading('Polity Foundation')
  await win.getByLabel('Page number').fill('3')
  await win.getByLabel('Page number').press('Enter')
  await win.locator('.textLayer span', { hasText: 'Money Bills' }).waitFor()
  await showBooks()
  // The toolbar wraps here, so the button stands beside the side panel (specs/side-panel.feature).
  const inside = async (where) => {
    const list = await win
      .getByRole('group', { name: 'Same topic in the other books' })
      .evaluate((node) => {
        const box = node.getBoundingClientRect()
        const at = (x, y) => node.contains(document.elementFromPoint(x, y))
        const whole =
          at(box.left + 3, box.top + box.height / 2) &&
          at(box.right - 3, box.top + box.height / 2) &&
          at(box.left + box.width / 2, box.top + 3) &&
          at(box.left + box.width / 2, box.bottom - 3)
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, whole }
      })
    assert(list.whole, `${where}: ${JSON.stringify(list)}`)
  }
  for (const [width, height] of [
    [1264, 680],
    [1084, 661],
    [1092, 536],
    [1366, 768]
  ]) {
    await win.setViewportSize({ width, height })
    await inside(`${width} x ${height}`)
  }
  await row(/Constitution Explained.*p\. 6 /s).waitFor()
  await row(/Governance Notes.*p\. 2 /s).waitFor()
  await row(/Indian Government Reader.*p\. 1 /s).waitFor()
  await win.getByText('This topic was not found here.').waitFor()
  await shot('2-dropdown')
  console.log('PASS  each book shows its page on the open topic, or that it has none')

  const viewer = win.getByRole('region', { name: 'PDF page viewer' })
  await viewer.evaluate((node) => (node.scrollTop = 137))
  const began = Date.now()
  await row(/Constitution Explained/).click()
  await win.locator('.textLayer span', { hasText: 'Ordinary laws need' }).waitFor()
  const took = Date.now() - began
  await heading('Constitution Explained')
  assert.equal(await pageNow(), '6')
  assert.equal(await win.getByTestId('page-stage').count(), 1)
  await win.waitForFunction(() => {
    const view = document.querySelector('[aria-label="PDF page viewer"]').getBoundingClientRect()
    const line = Array.from(document.querySelectorAll('.textLayer span')).find((s) =>
      s.textContent.includes('Ordinary laws')
    )
    const top = line.getBoundingClientRect().top - view.top
    return top >= 0 && top < view.height / 2
  })
  await shot('3-same-topic')
  console.log(`PASS  one click opens the other book at the paragraph (${took} ms)`)

  await showBooks()
  await row(/Polity Foundation.*where you were/s).click()
  await heading('Polity Foundation')
  await win.locator('.textLayer span', { hasText: 'Money Bills' }).waitFor()
  assert.equal(await pageNow(), '3')
  await win.waitForFunction(
    () => Math.abs(document.querySelector('[aria-label="PDF page viewer"]').scrollTop - 137) < 3
  )
  console.log('PASS  going back shows the same lines as before')

  await win.getByRole('button', { name: 'Next page' }).click()
  await win.locator('.textLayer span', { hasText: 'Emergency Provisions' }).waitFor()
  await showBooks()
  await row(/Governance Notes.*p\. 6 /s).click()
  await heading('Governance Notes')
  await win.locator('.textLayer span', { hasText: 'National Emergency' }).waitFor()
  console.log('PASS  a page turn moves the topic along in the other books')

  const span = win.locator('.textLayer span', { hasText: 'A written decision' })
  await span.scrollIntoViewIfNeeded()
  const box = await span.boundingBox()
  await win.mouse.move(box.x + 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 })
  await win.mouse.up()
  await win.getByLabel('Note (optional)').fill('Who has to write it?')
  await shot('4-line')
  await win.getByRole('button', { name: 'Doubt', exact: true }).click()
  await win.getByTestId('line-doubt').waitFor()
  await win.getByText('Bookmarks and doubts in this book (1)').waitFor()
  await shot('5-doubt')
  console.log('PASS  a doubt stays beside its line')

  await showBooks()
  await win.getByRole('button', { name: 'Ask what these books say' }).click()
  const answer = win.getByRole('region', { name: 'What your books say' })
  await answer.getByRole('button', { name: 'Constitution Explained, p. 3' }).waitFor()
  await shot('6-ask')
  console.log('PASS  without AI the question shows the places in the books')
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
