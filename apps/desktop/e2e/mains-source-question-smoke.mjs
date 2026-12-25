/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// This fixture maps the synthetic indexed PDF to the *fictional* reviewed node.
// Use the exact owner mapping API, not the UI's official-syllabus attestation:
// neither the fixture's PDF nor its node is an official UPSC source.
export async function mainsSourceQuestionSmoke(win, document, check, studyReceipts) {
  const node = 'e2e.ca.subject.topic.microtheme'
  const reference = `/syllabus/source-reference/${node}`
  const request = (method, path, body) =>
    win.evaluate((r) => window.jarvis.api(r), { method, path, body })
  const before = await studyReceipts()
  const page = await request('GET', `/library/documents/${document.id}/pages/2/chunks`)
  const prior = await request('GET', reference)
  const chunk = page.body[0]
  const selection = { document_id: document.id, chunk_id: chunk.id }
  const preview = await request('POST', reference + '/preview', selection)
  check(
    'native source-question synthetic mapping preview requires actual current local bytes',
    before.active === null &&
      before.status.every((s) => s === 200) &&
      page.status === 200 &&
      page.body.length === 1 &&
      prior.status === 200 &&
      prior.body.status === 'page-not-verified' &&
      prior.body.mapping_revision === null &&
      preview.status === 200 &&
      preview.body.quote === chunk.text &&
      preview.body.document_id === document.id &&
      preview.body.chunk_id === chunk.id &&
      preview.body.mapping_revision === null
  )
  if (
    prior.body.mapping_revision !== null ||
    preview.status !== 200 ||
    preview.body.quote !== chunk.text
  )
    throw new Error('Synthetic mapping fixture precondition failed')
  const mapping = await request('PUT', reference, {
    ...selection,
    source_digest: preview.body.source_digest,
    node_revision: preview.body.node_revision,
    expected_mapping_revision: preview.body.mapping_revision,
    confirmed: true
  })
  check(
    'native source-question owner mapping seeded only after checking exact synthetic PDF',
    mapping.status === 200 &&
      mapping.body.status === 'owner-mapped' &&
      mapping.body.source.source_digest === preview.body.source_digest &&
      mapping.body.source.quote === chunk.text
  )
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  const builder = win.getByRole('region', { name: 'Offline source question builder', exact: true })
  await builder
    .getByRole('button', { name: 'Build from reviewed local source', exact: true })
    .click()
  await builder.getByLabel('Reviewed microtheme', { exact: true }).selectOption(node)
  await builder.getByLabel('Practice directive', { exact: true }).selectOption('Analyse')
  await builder.getByLabel('Source question format', { exact: true }).selectOption('15')
  await builder.getByRole('button', { name: 'Preview source question', exact: true }).click()
  const edit = builder.getByLabel('Edit practice question', { exact: true })
  await edit.waitFor()
  const save = builder.getByRole('button', { name: 'Save reviewed source question', exact: true })
  const template = await edit.inputValue()
  check(
    'native offline directive preview shows exact quote and explicit non-official warning, with no saved entry',
    template.includes('Analyse') &&
      (await builder.locator('blockquote').textContent()) === chunk.text &&
      (await builder.getByText(/not official UPSC questions or AI-generated facts/).isVisible()) &&
      !(await save.isEnabled()) &&
      JSON.stringify(before) === JSON.stringify(await studyReceipts())
  )
  const prompt =
    'Analyse the invented navigation example as private practice, without assuming official facts.'
  await edit.fill(prompt)
  const confirm = builder.getByRole('checkbox', {
    name: 'I confirm this exact reviewed practice question.',
    exact: true
  })
  const permission = builder.getByRole('checkbox', {
    name: 'I may use the selected local source privately.',
    exact: true
  })
  check(
    'native edited question requires a new preview before either consent can be granted',
    !(await confirm.isEnabled()) && !(await permission.isEnabled()) && !(await save.isEnabled())
  )
  await builder.getByRole('button', { name: 'Review exact edited question', exact: true }).click()
  await confirm.check()
  check(
    'native edited question still requires separate private source permission',
    !(await save.isEnabled())
  )
  await permission.check()
  await save.click()
  await builder
    .getByText('Private historical question saved. Start timed practice from the bank.', {
      exact: true
    })
    .waitFor()
  const saved = await studyReceipts()
  const item = saved.questions.items.find((x) => x.prompt === prompt)
  const markup = win.getByRole('listitem').filter({ has: win.getByText(prompt, { exact: true }) })
  await markup.getByText(/Generated, not from UPSC/).waitFor()
  check(
    'native source-question stores a question marked as generated with historical attribution, not borrowed quote or official claim',
    saved.status.every((s) => s === 200) &&
      saved.questions.items.length === before.questions.items.length + 1 &&
      item?.origin === 'generated' &&
      item?.provenance === 'manual-authored' &&
      item?.marks === 15 &&
      item?.topic === node &&
      item?.attribution.includes('not current or official') &&
      item?.attribution.includes(preview.body.source_digest) &&
      !JSON.stringify(item).includes(chunk.text) &&
      saved.xp === before.xp &&
      saved.active === null &&
      JSON.stringify(saved.attempts) === JSON.stringify(before.attempts)
  )
  await markup.getByRole('button', { name: 'Start timed practice', exact: true }).click()
  await win.getByLabel('Your answer', { exact: true }).waitFor()
  const started = await studyReceipts()
  check(
    'native source-question starts ordinary draft with frozen bank identity, 15-mark timing and no score/credit',
    started.status.every((s) => s === 200) &&
      started.active?.source === 'question-bank' &&
      started.active?.bank_source?.question_id === item.id &&
      started.active?.bank_source?.question_revision === item.revision &&
      started.active?.prompt === prompt &&
      started.active?.marks === 15 &&
      started.active?.target_words === 250 &&
      started.active.deadline_ms - started.active.started_ms === 660000 &&
      started.active?.answer === '' &&
      started.active?.score_pct === null &&
      started.xp === before.xp
  )
  // Remove only records belonging to this synthetic helper to preserve prior smoke history.
  await win.getByRole('button', { name: 'Delete attempt', exact: true }).click()
  await win.getByRole('button', { name: 'Confirm delete', exact: true }).click()
  await win.getByText('Practice attempt deleted.', { exact: true }).waitFor()
  await markup.getByRole('button', { name: 'Remove question', exact: true }).click()
  await markup.getByRole('button', { name: 'Confirm removal from bank', exact: true }).click()
  await markup.waitFor({ state: 'hidden' })
  const cleared = await request('DELETE', reference, {
    expected_mapping_revision: mapping.body.mapping_revision
  })
  const final = await studyReceipts()
  check(
    'native source-question helper cleans only its synthetic entries without disturbing existing history or XP',
    cleared.status === 204 && JSON.stringify(final) === JSON.stringify(before)
  )
}
