/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Actual full-paper journey. These 20 prompts are expressly fictional owner-authored
// fixtures in the disposable profile, not UPSC material, answers or graded evidence.
export async function mainsFullPaperSmoke(win, check, studyReceipts, afterGsDeletion) {
  const base = '/mains/papers'
  const request = (method, path, body) =>
    win.evaluate((r) => window.jarvis.api(r), { method, path, body })
  const before = await studyReceipts()
  const initial = await request('GET', base)
  const initialCurrent = await request('GET', `${base}/current`)
  check(
    'native full-paper fixture starts with no prior full paper or active ordinary attempt',
    before.status.every((s) => s === 200) &&
      before.active === null &&
      initial.status === 200 &&
      initial.body.length === 0 &&
      initialCurrent.status === 200 &&
      initialCurrent.body === null
  )
  if (initial.body.length || initialCurrent.body !== null || before.active !== null)
    throw new Error('Full paper fixture must not overwrite existing practice')
  const questions = []
  for (let i = 0; i < 20; i++) {
    const shape = {
      prompt: `Discuss fictional study exercise ${String(i + 1).padStart(2, '0')} using your own reasoning.`,
      topic: 'Synthetic paper exercise',
      marks: i < 10 ? 10 : 15,
      provenance: 'manual-authored',
      attribution: 'Fictional private test fixture, not an official exam question.',
      allow_private_use: true
    }
    const created = await request('POST', '/mains/questions', shape)
    if (
      created.status !== 201 ||
      created.body.prompt !== shape.prompt ||
      created.body.provenance !== 'manual-authored' ||
      created.body.marks !== shape.marks
    )
      throw new Error('Could not create actual synthetic question fixture')
    questions.push(created.body)
  }
  const panel = win.getByRole('region', { name: 'Full-length GS paper practice', exact: true })
  await panel.getByRole('button', { name: 'Open full-paper practice', exact: true }).click()
  await panel.getByRole('button', { name: 'Load saved bank questions', exact: true }).click()
  const start = panel.getByRole('button', { name: 'Start full paper', exact: true })
  for (const question of questions) {
    await panel
      .getByRole('checkbox', {
        name: `${question.prompt} · ${question.marks} marks · ${question.topic}`,
        exact: true
      })
      .check()
  }
  check(
    'native full paper requires exact 10+10 distinct owner questions and explicit clock start',
    (await panel
      .getByText(/10\/10 ten-mark questions · 10\/10 fifteen-mark questions selected/)
      .isVisible()) && !(await start.isEnabled())
  )
  await panel
    .getByRole('checkbox', { name: /Start the continuous 180-minute paper clock now/ })
    .check()
  await start.click()
  await panel.getByRole('timer', { name: 'Full paper time remaining', exact: true }).waitFor()
  const started = await request('GET', `${base}/current`)
  const paper = started.body
  check(
    'native paper freezes ordered question identity and actual single 180-minute clock, no score',
    started.status === 200 &&
      paper.status === 'timed' &&
      paper.total_marks === 250 &&
      paper.score === null &&
      paper.deadline_ms - paper.started_ms === 10800000 &&
      paper.slots.length === 20 &&
      paper.slots.every(
        (slot, i) =>
          slot.slot_index === i &&
          slot.question_id === questions[i].id &&
          slot.question_revision === questions[i].revision &&
          slot.prompt === questions[i].prompt &&
          slot.marks === questions[i].marks &&
          slot.answer === ''
      )
  )
  const navigator = panel.getByRole('group', { name: 'Paper question navigator', exact: true })
  const first = navigator.getByRole('button', { name: /^Question 1,/ })
  const second = navigator.getByRole('button', { name: /^Question 2,/ })
  const answer = panel.getByLabel('Paper answer draft', { exact: true })
  const text = 'Fictional answer draft for a private example, without official assertions.'
  await answer.fill(text)
  check(
    'native full paper indicates current slot and blocks movement/finish until draft is saved',
    (await first.getAttribute('aria-current')) === 'true' &&
      !(await second.isEnabled()) &&
      !(await panel.getByRole('button', { name: 'Finish full paper', exact: true }).isEnabled())
  )
  await panel.getByRole('button', { name: 'Save and mark for revisit', exact: true }).click()
  await panel.getByText('Saved answer state.', { exact: true }).waitFor()
  const saved = await request('GET', `${base}/${paper.id}`)
  check(
    'native paper save retains exact draft and revisit flag in slot zero, never resets clock',
    saved.status === 200 &&
      saved.body.revision === paper.revision + 1 &&
      saved.body.slots[0].answer === text &&
      saved.body.slots[0].skipped === true &&
      saved.body.deadline_ms === paper.deadline_ms &&
      saved.body.score === null
  )
  await second.click()
  check(
    'native paper another slot has blank independent saved answer and current-state marker',
    (await answer.inputValue()) === '' && (await second.getAttribute('aria-current')) === 'true'
  )
  // Route reload is genuine UI remount, not clock manipulation or a 180-minute wait.
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  await panel.getByRole('button', { name: 'Open full-paper practice', exact: true }).click()
  await panel.getByRole('timer', { name: 'Full paper time remaining', exact: true }).waitFor()
  await first.click()
  const reread = await request('GET', `${base}/current`)
  check(
    'native full paper survives real route remount with original deadline, saved draft and revision',
    reread.status === 200 &&
      reread.body.id === paper.id &&
      reread.body.deadline_ms === paper.deadline_ms &&
      reread.body.revision === saved.body.revision &&
      (await answer.inputValue()) === text
  )
  const finish = panel.getByRole('button', { name: 'Finish full paper', exact: true })
  check(
    'native finish remains disabled without explicit owner approval',
    !(await finish.isEnabled())
  )
  await panel
    .getByRole('checkbox', { name: /Finish this paper using only its retained saved answers/ })
    .check()
  await finish.click()
  await panel.getByText('Finished paper · preserved timed artifact', { exact: true }).waitFor()
  const completed = await request('GET', `${base}/${paper.id}`)
  const current = await request('GET', `${base}/current`)
  const after = await studyReceipts()
  check(
    'native explicit finish preserves retained answers, blanks and no fabricated exam marks or XP',
    completed.status === 200 &&
      completed.body.status === 'finished' &&
      completed.body.finish_kind === 'timed' &&
      completed.body.revision === saved.body.revision + 1 &&
      completed.body.slots[0].answer === text &&
      completed.body.slots[0].skipped === true &&
      completed.body.slots.slice(1).every((slot) => slot.answer === '' && !slot.skipped) &&
      completed.body.score === null &&
      completed.body.remaining_ms === null &&
      current.status === 200 &&
      current.body === null &&
      (await panel
        .getByRole('timer', { name: 'Full paper time remaining', exact: true })
        .count()) === 0 &&
      after.xp === before.xp &&
      after.active === null &&
      JSON.stringify(after.attempts) === JSON.stringify(before.attempts)
  )
  await panel.getByRole('checkbox', { name: /Delete this private paper artifact/ }).check()
  await panel.getByRole('button', { name: 'Delete full paper', exact: true }).click()
  await panel.getByRole('heading', { name: 'Choose your own full paper', exact: true }).waitFor()
  const history = await request('GET', base)
  const kept = await request('GET', '/mains/questions?limit=50')
  check(
    'native paper delete keeps all its original bank questions',
    history.status === 200 &&
      history.body.length === 0 &&
      kept.status === 200 &&
      questions.every((q) =>
        kept.body.items.some((item) => item.id === q.id && item.revision === q.revision)
      )
  )
  // The next synthetic paper can exercise cross-format exclusion using real retained GS refs.
  if (afterGsDeletion) await afterGsDeletion(questions)
  for (const q of questions) {
    const deleted = await request(
      'DELETE',
      `/mains/questions/${q.id}?confirm=yes&revision=${q.revision}`
    )
    if (deleted.status !== 204) throw new Error('Could not remove exact synthetic question fixture')
  }
  check(
    'native full-paper helper cleans only its disposable test records',
    JSON.stringify(await studyReceipts()) === JSON.stringify(before)
  )
}
