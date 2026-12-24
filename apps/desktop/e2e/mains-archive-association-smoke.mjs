/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Only the existing, generated fictional PDF; no real examination PDFs are fetched.
export async function mainsArchiveAssociationSmoke(win, pdfPath, document, check, studyReceipts) {
  const expectedHash = createHash('sha256').update(readFileSync(pdfPath)).digest('hex')
  const hindi = { year: 2026, slot: 'language-a', choice: 'Hindi' }
  const essay = { year: 2026, slot: 'essay', choice: '' }
  const status = (paper) =>
    win.evaluate(
      (body) =>
        window.jarvis.api({ method: 'POST', path: '/mains/archive/association/status', body }),
      paper
    )
  const inventory = () =>
    win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/library/documents' }))
  const stableInventory = (response) =>
    response.body.map((item) =>
      Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'last_page'))
    )
  const before = await studyReceipts(),
    docs = await inventory()
  const beforeHindi = await status(hindi),
    beforeEssay = await status(essay)
  const archive = win.getByRole('region', { name: 'Mains archive · 2016–2026', exact: true })
  const list = archive.getByRole('list', { name: 'Nine Mains paper slots', exact: true })
  const panel = archive.getByRole('region', {
    name: 'Saved Library paper association',
    exact: true
  })
  const choose = async (slot) => {
    await list.getByRole('button', { name: `Select ${slot}`, exact: true }).click()
    await panel
      .getByRole('button', { name: 'Manage saved Library association', exact: true })
      .click()
    await panel
      .getByLabel('Already imported Library PDF', { exact: true })
      .selectOption(String(document.id))
  }
  const permit = panel.getByRole('checkbox', {
    name: 'I may use this selected PDF privately and associate it with this exact paper.',
    exact: true
  })
  const preview = panel.getByRole('button', {
    name: 'Preview exact paper association',
    exact: true
  })
  check(
    'native association fixture starts from exact unbound Hindi and Essay slots and actual indexed PDF',
    beforeHindi.status === 200 &&
      beforeHindi.body.status === 'unbound' &&
      beforeEssay.status === 200 &&
      beforeEssay.body.status === 'unbound' &&
      docs.status === 200 &&
      docs.body.some((d) => d.id === document.id)
  )
  if (beforeHindi.body.status !== 'unbound' || beforeEssay.body.status !== 'unbound')
    throw new Error('Refusing to overwrite any archive association')
  await archive.getByLabel('Exam year', { exact: true }).selectOption('2026')
  await archive.getByLabel('Qualifying Paper A', { exact: true }).selectOption('Hindi')
  await choose('essay')
  check(
    'native pinned association must be explicitly authorized before byte check',
    !(await preview.isEnabled())
  )
  await permit.check()
  await preview.click()
  await panel.getByText(/Could not verify or change this association/).waitFor()
  const afterEssay = await status(essay)
  check(
    'native pinned archive association rejects actual wrong synthetic indexed bytes without persistence',
    afterEssay.status === 200 &&
      JSON.stringify(afterEssay.body) === JSON.stringify(beforeEssay.body) &&
      (await panel
        .getByRole('button', { name: 'Save local paper association', exact: true })
        .count()) === 0
  )
  await choose('language-a')
  await permit.check()
  await preview.click()
  await panel
    .getByText('Selected local byte identity verified; no historical pin, edition unverified.', {
      exact: true
    })
    .waitFor()
  const save = panel.getByRole('button', { name: 'Save local paper association', exact: true })
  check(
    'native unpinned association previews the exact actual local SHA and requires separate save consent',
    (await panel.getByText(expectedHash, { exact: true }).isVisible()) &&
      !(await save.isEnabled()) &&
      JSON.stringify((await status(hindi)).body) === JSON.stringify(beforeHindi.body)
  )
  await panel
    .getByRole('checkbox', { name: 'Save this exact paper-to-Library association.', exact: true })
    .check()
  await save.click()
  await panel
    .getByText('Saved local paper association. Recheck before claiming a current match.', {
      exact: true
    })
    .waitFor()
  const saved = await status(hindi)
  check(
    'native explicit association stores exact slot, document/hash and fresh CAS revision but status remains pending',
    saved.status === 200 &&
      saved.body.status === 'pending-check' &&
      saved.body.document_id === document.id &&
      saved.body.document_sha256 === expectedHash &&
      saved.body.revision !== beforeHindi.body.revision &&
      (await panel
        .getByRole('button', { name: 'Open ordinary Library reader', exact: true })
        .count()) === 0
  )
  // Navigate away to discard in-memory observations; the persistent association remains pending.
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  await list.getByRole('button', { name: 'Select language-a', exact: true }).click()
  await panel.getByRole('button', { name: 'Manage saved Library association', exact: true }).click()
  await panel.getByText(/needs current check/).waitFor()
  const reopened = await status(hindi)
  check(
    'native route reopen preserves saved binding but no current-match claim',
    JSON.stringify(reopened.body) === JSON.stringify(saved.body) &&
      (await panel
        .getByRole('button', { name: 'Open ordinary Library reader', exact: true })
        .count()) === 0
  )
  await panel.getByRole('button', { name: 'Recheck saved Library PDF', exact: true }).click()
  await panel
    .getByText('Owner-attested local bytes checked; historical edition unverified.', {
      exact: true
    })
    .waitFor()
  check(
    'native explicit recheck displays exact current local hash, never authenticates official edition',
    (await panel.getByText(expectedHash, { exact: true }).isVisible()) &&
      (await panel.getByText(/Historical byte pin matched/).count()) === 0 &&
      JSON.stringify((await status(hindi)).body) === JSON.stringify(saved.body)
  )
  await panel.getByRole('button', { name: 'Open ordinary Library reader', exact: true }).click()
  const viewer = win.getByRole('region', { name: 'PDF page viewer', exact: true })
  await viewer.waitFor()
  await win
    .getByRole('heading', { name: docs.body.find((d) => d.id === document.id).title, exact: true })
    .waitFor()
  await win.waitForFunction(() =>
    document.querySelector('.textLayer')?.textContent?.includes('equality')
  )
  check(
    'native ordinary Reader handoff opens the existing fictional document page 1 without archive/official validation badge',
    (await win.getByRole('spinbutton', { name: 'Page number', exact: true }).inputValue()) ===
      '1' &&
      (await win.getByRole('region', { name: 'Verified selected source', exact: true }).count()) ===
        0 &&
      (await win
        .getByRole('region', { name: 'Checked original PDF preview', exact: true })
        .count()) === 0
  )
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  await list.getByRole('button', { name: 'Select language-a', exact: true }).click()
  await panel.getByRole('button', { name: 'Manage saved Library association', exact: true }).click()
  await panel.getByText(/needs current check/).waitFor()
  await panel.getByRole('button', { name: 'Remove saved association', exact: true }).click()
  check(
    'native detach needs separate owner confirmation',
    JSON.stringify((await status(hindi)).body) === JSON.stringify(saved.body)
  )
  await panel.getByRole('button', { name: 'Confirm remove paper association', exact: true }).click()
  await panel.getByText('No saved local association.', { exact: true }).waitFor()
  const detached = await status(hindi),
    finalDocs = await inventory(),
    final = await studyReceipts()
  check(
    'native detach removes only the explicit fixture label, preserves source, index and study XP',
    detached.status === 200 &&
      detached.body.status === 'unbound' &&
      detached.body.document_id === null &&
      detached.body.revision !== saved.body.revision &&
      finalDocs.status === 200 &&
      JSON.stringify(stableInventory(finalDocs)) === JSON.stringify(stableInventory(docs)) &&
      JSON.stringify(final) === JSON.stringify(before) &&
      createHash('sha256').update(readFileSync(pdfPath)).digest('hex') === expectedHash
  )
  await archive.getByRole('button', { name: 'Close paper selection', exact: true }).click()
}
