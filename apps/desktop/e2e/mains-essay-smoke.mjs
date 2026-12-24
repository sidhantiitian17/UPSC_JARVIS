/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// The year and candidate labels below are invented private test data, not an official paper roster.
export async function mainsEssaySmoke(win, check, studyReceipts) {
  const base = '/mains/non-gs-papers'
  const request = (method, path) => win.evaluate((r) => window.jarvis.api(r), { method, path })
  const before = await studyReceipts()
  const prior = await request('GET', base)
  const active = await request('GET', base + '/current')
  if (
    prior.status !== 200 ||
    prior.body.length !== 0 ||
    active.status !== 200 ||
    active.body !== null ||
    before.active !== null ||
    !before.status.every((s) => s === 200)
  )
    throw Error('Essay fixture requires an empty timed workshop, without overwriting practice')
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  const format = win.getByRole('region', { name: 'Non-GS paper format preview', exact: true })
  await format.getByRole('button', { name: 'Non-GS paper format preview', exact: true }).click()
  await format.getByLabel('Paper format', { exact: true }).selectOption('essay')
  await format.getByLabel('Paper year (2016–2026)', { exact: true }).fill('2024')
  const source = 'Fictional owner-reviewed Essay format fixture; not a real paper'
  await format.getByLabel('Owner source locator label', { exact: true }).fill(source)
  const candidates = [
    { group_id: 'Q2', section: 'A', selected: true },
    { group_id: 'Q4', section: 'A', selected: false },
    { group_id: 'Q8', section: 'B', selected: true }
  ]
  for (const [index, candidate] of candidates.entries()) {
    if (index > 0) await format.getByRole('button', { name: 'Add question group' }).click()
    const number = index + 1
    await format.getByLabel('Group ID ' + number, { exact: true }).fill(candidate.group_id)
    await format.getByLabel('Section ' + number, { exact: true }).fill(candidate.section)
    await format.getByLabel('Part IDs and marks ' + number, { exact: true }).fill('whole, 125')
    if (candidate.selected)
      await format.getByRole('checkbox', { name: 'Select group ' + number, exact: true }).check()
  }
  const validate = format.getByRole('button', {
    name: 'Validate paper format preview',
    exact: true
  })
  check('native Essay manifest requires explicit owner review', !(await validate.isEnabled()))
  await format.getByRole('checkbox', { name: /I reviewed this exact edition/ }).check()
  await validate.click()
  const validated = format.getByRole('region', { name: 'Validated owner format', exact: true })
  await validated
    .getByRole('heading', { name: 'Owner manifest fits the supported format' })
    .waitFor()
  check(
    'native synthetic Essay manifest distinguishes selected 250 marks from entered 375 candidate marks without official roster or timer',
    (await validated
      .getByText(/2 selected group\(s\) · 250 selected marks · 375 entered available marks/)
      .isVisible()) &&
      (await validated
        .getByText('Q4 · A · 125 marks · not selected', { exact: true })
        .isVisible()) &&
      (await validated.getByText(/No source authenticity, complete official roster/).isVisible()) &&
      (await validated.getByText(/No timer has started/).isVisible())
  )
  const panel = format.getByRole('region', { name: 'Non-GS timed practice', exact: true })
  await panel.getByRole('button', { name: 'Open non-GS timed practice', exact: true }).click()
  const setup = panel.getByRole('region', { name: 'Selected private non-GS prompts', exact: true })
  const chooser = setup.getByLabel('Selected part to prepare', { exact: true })
  const [a, b] = ['Fictional private Essay A prompt.', 'Fictional private Essay B prompt.']
  // The workshop loads persisted state asynchronously. Wait for its actual select to mount;
  // role counts taken immediately after opening are non-retrying.
  await chooser.waitFor()
  const choices = await chooser.evaluate((select) =>
    Array.from(select.options, (option) => ({
      value: option.value,
      text: option.text
    }))
  )
  check(
    'native Essay prompt editor offers only selected whole candidates, not Q4',
    JSON.stringify(choices) ===
      JSON.stringify([
        { value: '0', text: 'Q2 whole · 125 marks' },
        { value: '1', text: 'Q8 whole · 125 marks' }
      ])
  )
  await setup.getByLabel('Prompt Q2 whole', { exact: true }).fill(a)
  await chooser.selectOption('1')
  await setup.getByLabel('Prompt Q8 whole', { exact: true }).fill(b)
  await setup.getByRole('checkbox', { name: /I have the private edition/ }).check()
  await setup.getByRole('button', { name: 'Preview exact non-GS paper', exact: true }).click()
  await setup.getByRole('heading', { name: 'Review the exact selected paper' }).waitFor()
  const start = setup.getByRole('button', { name: 'Start non-GS paper', exact: true })
  const previewList = setup.getByRole('list')
  check(
    'native Essay preview freezes exact two owner prompts and requires distinct clock consent',
    (await previewList.getByRole('listitem').count()) === 2 &&
      (await previewList.getByText(a, { exact: true }).isVisible()) &&
      (await previewList.getByText(b, { exact: true }).isVisible()) &&
      (await previewList
        .getByRole('listitem')
        .filter({ hasText: /Q4 whole/ })
        .count()) === 0 &&
      !(await start.isEnabled()) &&
      (await request('GET', base + '/current')).body === null
  )
  await setup
    .getByRole('checkbox', { name: /Start the continuous 180-minute paper clock now/ })
    .check()
  await start.click()
  await panel.getByRole('timer', { name: 'Non-GS paper time remaining', exact: true }).waitFor()
  const started = await request('GET', base + '/current')
  const paper = started.body
  check(
    'native Essay uses exact owner-selected frozen slots A/B, one 180-minute server clock, no grade',
    started.status === 200 &&
      paper.status === 'timed' &&
      paper.paper === 'essay' &&
      paper.year === 2024 &&
      paper.manifest.source_locator === source &&
      paper.manifest.groups.length === 3 &&
      paper.manifest.groups.every(
        (g, i) =>
          g.group_id === candidates[i].group_id &&
          g.section === candidates[i].section &&
          g.selected === candidates[i].selected &&
          g.parts.length === 1 &&
          g.parts[0].part_id === 'whole' &&
          g.parts[0].marks === 125
      ) &&
      paper.deadline_ms - paper.started_ms === 10800000 &&
      paper.score === null &&
      paper.slots.length === 2 &&
      paper.slots.every(
        (s, i) =>
          s.slot_index === i &&
          s.group_id === ['Q2', 'Q8'][i] &&
          s.part_id === 'whole' &&
          s.marks === 125 &&
          s.prompt === [a, b][i] &&
          s.answer === '' &&
          !s.skipped
      )
  )
  const finish = panel.getByRole('button', { name: 'Finish non-GS paper', exact: true })
  check('native Essay finish is separately confirmed', !(await finish.isEnabled()))
  await panel.getByRole('checkbox', { name: /Finish with retained answers only/ }).check()
  await finish.click()
  await panel.getByText(/Finished — timed artifact/).waitFor()
  const finished = await request('GET', base + '/' + paper.id)
  const noCurrent = await request('GET', base + '/current')
  check(
    'native explicit Essay finish retains both blank frozen slots without score, XP, or ordinary attempt',
    finished.status === 200 &&
      finished.body.status === 'finished' &&
      finished.body.finish_kind === 'timed' &&
      finished.body.revision === paper.revision + 1 &&
      finished.body.score === null &&
      finished.body.remaining_ms === null &&
      JSON.stringify(finished.body.slots) === JSON.stringify(paper.slots) &&
      noCurrent.status === 200 &&
      noCurrent.body === null &&
      JSON.stringify(await studyReceipts()) === JSON.stringify(before)
  )
  const remove = panel.getByRole('button', { name: 'Delete non-GS paper', exact: true })
  check('native Essay deletion requires independent consent', !(await remove.isEnabled()))
  await panel
    .getByRole('checkbox', { name: /Delete this private paper and its retained answers/ })
    .check()
  await remove.click()
  await panel.getByRole('heading', { name: 'Enter your selected private prompts' }).waitFor()
  const history = await request('GET', base)
  check(
    'native confirmed Essay deletion removes only synthetic artifact without any study receipt change',
    history.status === 200 &&
      history.body.length === 0 &&
      JSON.stringify(await studyReceipts()) === JSON.stringify(before)
  )
}
