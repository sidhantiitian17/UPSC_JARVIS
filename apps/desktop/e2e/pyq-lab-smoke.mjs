/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Offline only: never presses Download, so CI does not depend on upsc.gov.in.
export async function pyqLabSmoke(win, check) {
  const get = (path) => win.evaluate((p) => window.jarvis.api({ method: 'GET', path: p }), path)
  const button = (name) => win.getByRole('button', { name, exact: true })
  const openLab = async () => {
    await win.click('nav[aria-label="Main"] >> text=Today')
    await win.click('nav[aria-label="Main"] >> text=PYQ Lab')
    await button('Practice lab & original papers').click()
  }
  await openLab()
  await button('Download 2025 GS I').waitFor()
  const booklets = await get('/pyq/lab/booklets')
  check(
    'practice lab lists 22 original papers and opening it downloads nothing',
    booklets.status === 200 &&
      booklets.body.length === 22 &&
      booklets.body.every((b) => b.saved === false)
  )
  await button('Question practice').click()
  await win.getByLabel('Questions', { exact: true }).fill('2')
  await button('Start timed test').click()
  const cards = win.locator('section[aria-label="PYQ practice lab"] article')
  await cards.first().waitFor()
  const drawn = await cards.count()
  await cards
    .first()
    .getByRole('button', { name: /^\(a\) / })
    .click()
  const hidden = (await win.getByText(/No verified key|Your verified answer/).count()) === 0
  await button('Submit').click()
  await win.getByText(/1 skipped/).waitFor()
  check('real corpus timed test hides feedback until submission', drawn === 2 && hidden)
  // The history write is queued after submission.
  let journal
  for (let i = 0; i < 40; i++) {
    journal = await get('/pyq/lab/journal')
    if (journal.body.history?.length) break
    await win.waitForTimeout(100)
  }
  const [attempt] = journal.body.history
  check(
    'unverified dataset answers stay unscored in saved lab history',
    attempt?.ids.length === 2 &&
      Object.keys(attempt.picks).length === 1 &&
      Object.keys(attempt.keys).length === 0
  )
  await openLab()
  await button('History').click()
  check(
    'practice lab history survives leaving the screen',
    await win.getByText('GS Paper I practice').isVisible()
  )
  await button('Back to PYQ Lab').click()
}
