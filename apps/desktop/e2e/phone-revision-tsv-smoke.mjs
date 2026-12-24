/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

// The caller has already exposed this fictional naturally due card in the normal Review UI.
// Linux native flow only, as Windows export intentionally fails closed. The existing synthetic
// dialog adapter supplies explicit owner choices, while real main/sidecar/writer do all work.
export async function phoneRevisionTsvSmoke(app, win, userData, card, answer, check, receipts) {
  const output = path.join(userData, 'synthetic-phone-revision.tsv')
  if (existsSync(output)) throw Error('TSV fixture path must not already exist')
  const region = win.getByRole('region', { name: 'Private phone revision export', exact: true })
  const before = await receipts()
  await region.getByRole('button', { name: 'Open phone revision export', exact: true }).click()
  const selected = region.getByRole('checkbox', {
    name: new RegExp('· card ' + card.card_id + '$')
  })
  await selected.waitFor()
  await selected.check()
  const prepare = region.getByRole('button', { name: 'Preview selected phone cards', exact: true })
  check(
    'native phone TSV requires explicit private use for this already exposed card',
    !(await prepare.isEnabled()) && !existsSync(output)
  )
  await region
    .getByRole('checkbox', { name: /I confirm my private use of the selected card/ })
    .check()
  await prepare.click()
  const preview = region.getByRole('region', { name: 'Exact phone export preview', exact: true })
  await preview.waitFor()
  const row = preview.getByRole('listitem')
  const hashLabel = await preview.getByText(/^File SHA-256:/).textContent()
  const digest = hashLabel?.match(/File SHA-256: ([a-f0-9]{64})$/)?.[1]
  const bytesLabel = await preview.getByText(/^1 notes · \d+ UTF-8 bytes/).textContent()
  const expectedBytes = Number(bytesLabel?.match(/1 notes · (\d+) UTF-8 bytes/)?.[1])
  const save = preview.getByRole('button', { name: 'Save private revision TSV', exact: true })
  check(
    'native exact TSV preview binds one already exposed synthetic question and recorded answer, without file',
    (await row.count()) === 1 &&
      (await row.getByText(card.stem, { exact: false }).isVisible()) &&
      (await row.getByText('Answer: ' + answer, { exact: true }).isVisible()) &&
      !!digest &&
      Number.isSafeInteger(expectedBytes) &&
      expectedBytes > 0 &&
      !(await save.isEnabled()) &&
      !existsSync(output)
  )
  await app.evaluate(({ dialog }) => {
    dialog._smokePhoneBefore = { message: dialog.showMessageBox, chooser: dialog.showSaveDialog }
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  })
  try {
    const approve = preview.getByRole('checkbox', {
      name: /I reviewed this exact private TSV preview/
    })
    await approve.check()
    await save.click()
    await region.getByText('Export cancelled.', { exact: true }).waitFor()
    check('native TSV dialog cancellation creates no file', !existsSync(output))
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, output)
    await approve.check()
    await save.click()
    await region.getByText(/^Saved private TSV:/).waitFor()
    const data = readFileSync(output)
    const fileHash = createHash('sha256').update(data).digest('hex')
    check(
      'native explicit Linux TSV save matches exact preview digest and byte count with private no-HTML header and permissions',
      fileHash === digest &&
        data.length === expectedBytes &&
        data
          .toString('utf8')
          .startsWith(
            '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n'
          ) &&
        data.toString('utf8').includes(card.stem.replaceAll('"', '""')) &&
        data.toString('utf8').includes('"' + answer.replaceAll('"', '""') + '"') &&
        (statSync(output).mode & 0o777) === 0o600
    )
    await approve.check()
    await save.click()
    await region
      .getByText('The chosen file already exists. Choose another filename.', { exact: true })
      .waitFor()
    const after = await receipts()
    check(
      'native repeated same-path save refuses overwrite without scheduling, review, or XP effects',
      createHash('sha256').update(readFileSync(output)).digest('hex') === fileHash &&
        before.statuses.every((s) => s === 200) &&
        after.statuses.every((s) => s === 200) &&
        before.weekly.logged_updates === after.weekly.logged_updates &&
        before.reviewed === after.reviewed &&
        before.xp === after.xp &&
        before.queue.every((old) =>
          after.queue.some((current) => JSON.stringify(current) === JSON.stringify(old))
        )
    )
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = dialog._smokePhoneBefore.message
      dialog.showSaveDialog = dialog._smokePhoneBefore.chooser
      delete dialog._smokePhoneBefore
    })
    rmSync(output, { force: true })
  }
  await region.getByRole('button', { name: 'Close phone revision export', exact: true }).click()
}
