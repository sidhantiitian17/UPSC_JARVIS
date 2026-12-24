/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Fixture PDF is the generated two-page fictional study file, never an actual UPSC paper.
export async function mainsArchiveSmoke(win, pdfPath, check, studyReceipts) {
  const net = []
  const observe = (request) => {
    if (
      /^https?:\/\//i.test(request.url()) &&
      !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(request.url())
    )
      net.push(request.url())
  }
  win.on('request', observe)
  const inventory = () =>
    win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/library/documents' }))
  try {
    const before = await studyReceipts(),
      documents = await inventory()
    const archive = win.getByRole('region', { name: 'Mains archive · 2016–2026', exact: true })
    await archive
      .getByText(
        /99\/99 historical source locators.*77\/99 historical digest pins.*0 current session byte matches/
      )
      .waitFor()
    const rows = archive.getByRole('list', { name: 'Nine Mains paper slots', exact: true })
    check(
      'native Mains archive is a historical metadata roster, nine slots in selected year, no installed byte matches',
      (await rows.getByRole('listitem').count()) === 9 &&
        (await archive.getByText(/not an installed question corpus/).isVisible())
    )
    await archive.getByLabel('Exam year', { exact: true }).selectOption('2026')
    await rows.getByRole('button', { name: 'Select essay', exact: true }).click()
    const selected = archive.getByRole('region', { name: 'Selected paper', exact: true })
    const file = selected.getByLabel('Local Mains PDF', { exact: true })
    const allow = selected.getByRole('checkbox', {
      name: 'I am authorized to use this private local PDF.',
      exact: true
    })
    check(
      'native Mains archive pinned slot requires authorization before accepting file bytes',
      !(await file.isEnabled()) && (await selected.getByText(/Historical SHA-256:/).isVisible())
    )
    await allow.check()
    // Playwright uploads the actual disposable file to the input; this is not an OS-dialog test.
    await file.setInputFiles(pdfPath)
    await selected
      .getByText('Refused: digest differs from the historical edition pin.', { exact: true })
      .waitFor()
    check(
      'native historical pin rejects wrong actual fictional PDF and never shows it as original',
      (await selected
        .getByRole('button', { name: 'Open digest-matched local PDF', exact: true })
        .count()) === 0 &&
        (await selected
          .getByRole('region', { name: 'Checked original PDF preview', exact: true })
          .count()) === 0
    )
    await rows.getByRole('button', { name: 'Select language-a', exact: true }).click()
    check(
      'native unpinned slot switch resets authorization and previous rejected file',
      !(await file.isEnabled()) &&
        (await selected.getByText('No local file checked.', { exact: true }).isVisible())
    )
    await allow.check()
    await file.setInputFiles(pdfPath)
    await selected
      .getByText('Owner-supplied local PDF; no historical digest pin. Edition unverified.', {
        exact: true
      })
      .waitFor()
    check(
      'native unverified bytes require separate explicit preview, never a historical match',
      (await selected
        .getByRole('button', { name: 'Open unverified private PDF', exact: true })
        .isEnabled()) &&
        (await selected
          .getByRole('region', { name: 'Unverified private PDF preview', exact: true })
          .count()) === 0 &&
        (await selected
          .getByRole('button', { name: 'Open digest-matched local PDF', exact: true })
          .count()) === 0
    )
    await selected.getByRole('button', { name: 'Open unverified private PDF', exact: true }).click()
    const viewer = selected.getByRole('region', {
      name: 'Unverified private PDF preview',
      exact: true
    })
    await viewer.getByRole('img', { name: 'Local PDF page 1', exact: true }).waitFor()
    await viewer.getByText('Page 1 of 2', { exact: true }).waitFor()
    check(
      'native unpinned preview is accurately labeled and renders actual local fictional bytes',
      (await viewer.getByText(/Edition unverified/).isVisible()) &&
        (await viewer.getByText('Page 1 of 2', { exact: true }).isVisible()) &&
        (await selected
          .getByRole('region', { name: 'Checked original PDF preview', exact: true })
          .count()) === 0
    )
    await viewer.getByRole('button', { name: 'Next page', exact: true }).click()
    await viewer.getByRole('img', { name: 'Local PDF page 2', exact: true }).waitFor()
    await allow.uncheck()
    await viewer.waitFor({ state: 'hidden' })
    check(
      'native revoking preview authorization clears displayed bytes, no external URL requests or persistent library/study changes',
      !(await file.isEnabled()) &&
        (await selected.getByText('No local file checked.', { exact: true }).isVisible()) &&
        JSON.stringify(await inventory()) === JSON.stringify(documents) &&
        documents.status === 200 &&
        JSON.stringify(await studyReceipts()) === JSON.stringify(before) &&
        net.length === 0
    )
    await selected.getByRole('button', { name: 'Close paper selection', exact: true }).click()
  } finally {
    win.off('request', observe)
  }
}
