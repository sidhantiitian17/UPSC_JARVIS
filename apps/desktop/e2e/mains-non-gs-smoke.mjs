/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Synthetic qualifying Hindi format only: no official questions, exam scores or real media.
// Called after the ordinary GS fixture's paper is deleted, while its 20 valid bank refs remain.
export async function mainsNonGsSmoke(win, questions, check, studyReceipts) {
  const base = '/mains/non-gs-papers'
  const request = (method, path, body) =>
    win.evaluate((r) => window.jarvis.api(r), { method, path, body })
  const before = await studyReceipts()
  const [prior, active, gs] = await Promise.all([
    request('GET', base),
    request('GET', `${base}/current`),
    request('GET', '/mains/papers/current')
  ])
  check(
    'native non-GS fixture begins without any active or prior paper, keeping real GS bank refs for exclusion',
    before.status.every((s) => s === 200) &&
      before.active === null &&
      prior.status === 200 &&
      prior.body.length === 0 &&
      active.status === 200 &&
      active.body === null &&
      gs.status === 200 &&
      gs.body === null &&
      questions.length === 20
  )
  if (
    prior.status !== 200 ||
    prior.body.length ||
    active.body !== null ||
    gs.body !== null ||
    before.active !== null ||
    questions.length !== 20
  )
    throw Error('Non-GS fixture preconditions failed; never overwrite unrelated practice')
  const format = win.getByRole('region', { name: 'Non-GS paper format preview', exact: true })
  await format.getByRole('button', { name: 'Non-GS paper format preview', exact: true }).click()
  await format.getByLabel('Paper format', { exact: true }).selectOption('qualifying-hindi')
  await format
    .getByRole('textbox', { name: 'Owner source locator label', exact: true })
    .fill('Fictional private owner format fixture; not an official examination')
  await format.getByRole('textbox', { name: 'Group ID 1', exact: true }).fill('Q1')
  await format.getByLabel('Part IDs and marks 1', { exact: true }).fill('a, 100\nb, 200')
  await format.getByRole('checkbox', { name: 'Select group 1', exact: true }).check()
  const validate = format.getByRole('button', {
    name: 'Validate paper format preview',
    exact: true
  })
  check(
    'native non-GS structural format must be owner reviewed before validating',
    !(await validate.isEnabled())
  )
  await format.getByRole('checkbox', { name: /I reviewed this exact edition/ }).check()
  await validate.click()
  const validated = format.getByRole('region', { name: 'Validated owner format', exact: true })
  await validated
    .getByRole('heading', { name: 'Owner manifest fits the supported format', exact: true })
    .waitFor()
  check(
    'native synthetic qualifying manifest checks structural 300 allocated marks, no timer or official roster',
    (await validated
      .getByText(/1 selected group\(s\) · 300 selected marks · 300 entered available marks/)
      .isVisible()) &&
      (await validated.getByText(/No timer has started/).isVisible()) &&
      (await request('GET', `${base}/current`)).body === null
  )
  const panel = format.getByRole('region', { name: 'Non-GS timed practice', exact: true })
  await panel.getByRole('button', { name: 'Open non-GS timed practice', exact: true }).click()
  const preparation = panel.getByRole('region', {
    name: 'Selected private non-GS prompts',
    exact: true
  })
  const a = 'Synthetic private qualifying prompt A; no official question content.'
  const b = 'Synthetic private qualifying prompt B; no official question content.'
  await preparation.getByLabel('Prompt Q1 a', { exact: true }).fill(a)
  await preparation.getByLabel('Selected part to prepare', { exact: true }).selectOption('1')
  await preparation.getByLabel('Prompt Q1 b', { exact: true }).fill(b)
  const pre = preparation.getByRole('button', { name: 'Preview exact non-GS paper', exact: true })
  check(
    'native exact selected-part preview requires explicit private-use permission',
    !(await pre.isEnabled())
  )
  await preparation.getByRole('checkbox', { name: /I have the private edition/ }).check()
  await pre.click()
  await preparation
    .getByRole('heading', { name: 'Review the exact selected paper', exact: true })
    .waitFor()
  const begin = preparation.getByRole('button', { name: 'Start non-GS paper', exact: true })
  const previewList = preparation.getByRole('list')
  check(
    'native preview shows both synthetic prompts and requires fresh start confirmation without writing an active paper',
    (await previewList.getByRole('listitem').count()) === 2 &&
      (await previewList.getByText(a, { exact: true }).isVisible()) &&
      (await previewList.getByText(b, { exact: true }).isVisible()) &&
      !(await begin.isEnabled()) &&
      (await request('GET', `${base}/current`)).body === null
  )
  await preparation
    .getByRole('checkbox', { name: /Start the continuous 180-minute paper clock now/ })
    .check()
  await begin.click()
  await panel.getByRole('timer', { name: 'Non-GS paper time remaining', exact: true }).waitFor()
  const started = await request('GET', `${base}/current`),
    paper = started.body
  check(
    'native timed artifact has exact two selected synthetic parts, structural marks and single server clock without grade',
    started.status === 200 &&
      paper.status === 'timed' &&
      paper.paper === 'qualifying-hindi' &&
      paper.score === null &&
      paper.deadline_ms - paper.started_ms === 10800000 &&
      paper.slots.length === 2 &&
      paper.slots.every(
        (slot, i) =>
          slot.slot_index === i &&
          slot.group_id === 'Q1' &&
          slot.part_id === ['a', 'b'][i] &&
          slot.marks === [100, 200][i] &&
          slot.prompt === [a, b][i] &&
          slot.answer === '' &&
          !slot.skipped
      )
  )
  // Both requests use a fully valid ordinary payload and the actual 20 retained GS question refs.
  // The cross-format guard, not malformed input or missing questions, must be the blocker.
  const ordinaryBlocked = await request('POST', '/mains/attempts', {
    prompt: 'Synthetic exclusion control.',
    marks: 10
  })
  const gsBlocked = await request('POST', '/mains/papers', {
    questions: questions.map((q) => ({ question_id: q.id, question_revision: q.revision })),
    confirm: true
  })
  const afterExclusion = await studyReceipts()
  const gsCurrent = await request('GET', '/mains/papers/current')
  check(
    'native unfinished non-GS paper refuses valid ordinary and GS starts, specifically by shared exclusion',
    ordinaryBlocked.status === 409 &&
      String(ordinaryBlocked.body.detail).includes('unfinished non-GS paper') &&
      gsBlocked.status === 409 &&
      String(gsBlocked.body.detail).includes('unfinished non-GS paper') &&
      gsCurrent.status === 200 &&
      gsCurrent.body === null &&
      JSON.stringify(afterExclusion) === JSON.stringify(before)
  )
  const answer = panel.getByLabel('Non-GS answer draft', { exact: true })
  const part = panel.getByLabel('Current answer part', { exact: true })
  const formatAnswer = 'Fictional private retained draft; not an official answer.'
  await answer.fill(formatAnswer)
  check(
    'native unsaved non-GS text disables navigation and finish',
    !(await part.isEnabled()) &&
      !(await panel.getByRole('button', { name: 'Finish non-GS paper', exact: true }).isEnabled())
  )
  await panel
    .getByRole('button', { name: 'Save and mark non-GS part for revisit', exact: true })
    .click()
  await panel.getByText(/Retained saved answer\./).waitFor()
  const saved = await request('GET', `${base}/${paper.id}`)
  check(
    'native saved non-GS draft records exact slot and revisit independently; no clock reset',
    saved.status === 200 &&
      saved.body.revision === paper.revision + 1 &&
      saved.body.slots[0].answer === formatAnswer &&
      saved.body.slots[0].skipped === true &&
      saved.body.slots[1].answer === '' &&
      saved.body.deadline_ms === paper.deadline_ms
  )
  await part.selectOption('1')
  check('native second part remains independently blank', (await answer.inputValue()) === '')
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  await panel.getByRole('button', { name: 'Open non-GS timed practice', exact: true }).click()
  await panel.getByRole('timer', { name: 'Non-GS paper time remaining', exact: true }).waitFor()
  await part.selectOption('0')
  const reread = await request('GET', `${base}/current`)
  check(
    'native route remount retains original non-GS artifact clock and saved answer',
    reread.status === 200 &&
      reread.body.id === paper.id &&
      reread.body.revision === saved.body.revision &&
      reread.body.deadline_ms === paper.deadline_ms &&
      (await answer.inputValue()) === formatAnswer
  )
  const finish = panel.getByRole('button', { name: 'Finish non-GS paper', exact: true })
  check('native timed finish needs explicit retained-answer approval', !(await finish.isEnabled()))
  await panel.getByRole('checkbox', { name: /Finish with retained answers only/ }).check()
  await finish.click()
  await panel.getByText(/Finished — timed artifact/).waitFor()
  const completed = await request('GET', `${base}/${paper.id}`),
    current = await request('GET', `${base}/current`)
  check(
    'native explicit non-GS finish retains draft/blank, no grading, XP or ordinary attempts',
    completed.status === 200 &&
      completed.body.status === 'finished' &&
      completed.body.finish_kind === 'timed' &&
      completed.body.slots[0].answer === formatAnswer &&
      completed.body.slots[0].skipped === true &&
      completed.body.slots[1].answer === '' &&
      !completed.body.slots[1].skipped &&
      completed.body.revision === saved.body.revision + 1 &&
      completed.body.score === null &&
      completed.body.remaining_ms === null &&
      current.status === 200 &&
      current.body === null &&
      (await panel
        .getByRole('timer', { name: 'Non-GS paper time remaining', exact: true })
        .count()) === 0 &&
      JSON.stringify(await studyReceipts()) === JSON.stringify(before)
  )
  await panel
    .getByRole('checkbox', { name: /Delete this private paper and its retained answers/ })
    .check()
  await panel.getByRole('button', { name: 'Delete non-GS paper', exact: true }).click()
  // Remount left the format wizard empty; deletion returns to this unbound state.
  await panel.getByText(/To create a paper, first validate your own format/).waitFor()
  const history = await request('GET', base)
  check(
    'native confirmed deletion removes only the synthetic non-GS artifact and preserves all prior GS fixture questions',
    history.status === 200 &&
      history.body.length === 0 &&
      JSON.stringify(await studyReceipts()) === JSON.stringify(before)
  )
}
