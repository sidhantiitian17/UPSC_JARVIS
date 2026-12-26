/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Exercises the real built renderer, IPC and sidecar on the disposable study profile.
// The only source is the invented PDF written by launch-smoke, not owner content.
export async function mainsValueBankSmoke(win, document, check, studyReceipts) {
  const bankPath = '/mains/value-bank'
  const get = (path) => win.evaluate((p) => window.jarvis.api({ method: 'GET', path: p }), path)
  const original = await studyReceipts()
  const initial = await get(bankPath)
  const page = await get(`/library/documents/${document.id}/pages/2/chunks`)
  check(
    'native value bank starts empty with an actual synthetic indexed source and existing draft',
    initial.status === 200 &&
      initial.body.length === 0 &&
      page.status === 200 &&
      page.body.length === 1 &&
      original.active?.status === 'draft' &&
      original.status.every((s) => s === 200)
  )
  const chunk = page.body[0]
  const note = 'Fictional owner label for a private practice example.'
  const answer = win.getByLabel('Your answer', { exact: true })
  const originalDraft = await answer.inputValue()
  const bank = win.getByRole('region', { name: 'Value-addition bank', exact: true })
  await bank.getByRole('button', { name: 'Open value-addition bank' }).click()
  await bank.getByLabel('Authorized local PDF', { exact: true }).selectOption(String(document.id))
  await bank.getByLabel('PDF page', { exact: true }).fill('2')
  await bank.getByRole('button', { name: 'Choose paragraph', exact: true }).click()
  await bank
    .getByRole('button', { name: `Preview paragraph ${chunk.ordinal + 1}`, exact: true })
    .click()
  await bank.getByRole('heading', { name: 'Exact source preview', exact: true }).waitFor()
  const prior = await get(bankPath)
  const exact = await bank.locator('blockquote').textContent()
  const saveButton = bank.getByRole('button', { name: 'Confirm save entry', exact: true })
  await bank.getByLabel('Private owner note', { exact: true }).fill(note)
  check(
    'native value-bank exact preview has no implicit persistence or consent',
    exact === chunk.text &&
      prior.status === 200 &&
      prior.body.length === 0 &&
      !(await saveButton.isEnabled()) &&
      (await answer.inputValue()) === originalDraft
  )
  await bank.getByRole('checkbox', { name: /reviewed this exact authorized passage/ }).check()
  await saveButton.click()
  await bank
    .getByText('Saved owner labels. Source must be checked again before use.', { exact: true })
    .waitFor()
  const metadata = await get(bankPath)
  const entry = metadata.body[0]
  check(
    'native value-bank save creates one metadata-only record, no extracted text or private note',
    metadata.status === 200 &&
      metadata.body.length === 1 &&
      entry.document_id === document.id &&
      entry.page === 2 &&
      entry.category === 'quote' &&
      entry.status === 'needs-check' &&
      !('owner_note' in entry) &&
      !('passage' in entry) &&
      !('quote' in entry)
  )
  await bank.getByRole('button', { name: 'Close value-addition bank' }).click()
  await bank.getByRole('button', { name: 'Open value-addition bank' }).click()
  const entryRow = bank.locator(`[data-value-entry-id="${entry.id}"]`)
  // The contextual accessible names deliberately identify the specific saved row.
  const entryLabel = `1: ${entry.document_title} page ${entry.page}`
  const reviewButton = entryRow.getByRole('button', {
    name: `Review source for entry ${entryLabel}`,
    exact: true
  })
  await reviewButton.waitFor()
  check(
    'native value-bank reopened list does not reveal text or private note',
    (await bank.locator('blockquote').count()) === 0 &&
      (await bank.getByLabel('Private owner note').count()) === 0
  )
  await reviewButton.click()
  await bank.getByRole('heading', { name: 'Current local source review', exact: true }).waitFor()
  const reviewed = await get(`${bankPath}/${entry.id}/review`)
  check(
    'native value-bank review matches actual local edition before use',
    reviewed.status === 200 &&
      reviewed.body.status === 'verified-local-edition' &&
      reviewed.body.owner_note === note &&
      reviewed.body.passage.document_id === document.id &&
      reviewed.body.passage.chunk_id === chunk.id &&
      reviewed.body.passage.quote === chunk.text &&
      reviewed.body.version === entry.version &&
      (await bank.locator('blockquote').textContent()) === chunk.text &&
      (await answer.inputValue()) === originalDraft
  )
  await bank.getByRole('button', { name: 'Recheck and append to draft', exact: true }).click()
  await bank
    .getByText('Appended to unsaved answer. Save draft when ready.', { exact: true })
    .waitFor()
  const expected = `${originalDraft}\n\n${chunk.text}\n[Source: ${entry.document_title}, p. 2]`
  const afterAppend = await studyReceipts()
  check(
    'native value-bank appends only to transient draft, not stored attempt, score or XP',
    (await answer.inputValue()) === expected &&
      JSON.stringify(original) === JSON.stringify(afterAppend)
  )
  // Preserve original smoke's subsequent draft and backup assertions.
  await answer.fill(originalDraft)
  await entryRow.getByRole('button', { name: `Delete entry ${entryLabel}`, exact: true }).click()
  const beforeDelete = await get(bankPath)
  check(
    'native value-bank deletion requires separate confirmation',
    beforeDelete.status === 200 && beforeDelete.body.length === 1
  )
  await bank.getByRole('button', { name: 'Confirm delete bank entry', exact: true }).click()
  await bank.getByText('Entry deleted.', { exact: true }).waitFor()
  const afterDelete = await get(bankPath)
  check(
    'native value-bank deletion removes only saved labels and preserves actual source and draft',
    afterDelete.status === 200 &&
      afterDelete.body.length === 0 &&
      JSON.stringify(page) ===
        JSON.stringify(await get(`/library/documents/${document.id}/pages/2/chunks`)) &&
      JSON.stringify(original) === JSON.stringify(await studyReceipts()) &&
      (await answer.inputValue()) === originalDraft
  )
  await bank.getByRole('button', { name: 'Close value-addition bank' }).click()
}
