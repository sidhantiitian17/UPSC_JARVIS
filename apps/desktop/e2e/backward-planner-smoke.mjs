/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Read-only actual planner journey using the loaded fictional reviewed microtheme.
export async function backwardPlannerSmoke(win, check) {
  const title = 'Synthetic edition lineage microtheme'
  await win.getByRole('button', { name: 'Exam horizon preview', exact: true }).click()
  const panel = win.getByRole('region', { name: 'Backward exam-date planner', exact: true })
  await panel.getByRole('button', { name: 'Plan backward from exam date', exact: true }).click()
  await panel.getByText(/locally reviewed active microthemes/).waitFor()
  const startField = panel.getByLabel('Study start date', { exact: true })
  const today = await startField.inputValue()
  const next = (days) => {
    const date = new Date(`${today}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
  }
  const start = next(2),
    unknown = next(3),
    revision = next(4),
    exam = next(5)
  const snapshot = () =>
    win.evaluate(
      async (days) => {
        const get = (path) => window.jarvis.api({ method: 'GET', path })
        const [planner, progress, ...schedule] = await Promise.all([
          get('/planner/status'),
          get('/gamification/progress'),
          ...days.map((day) => get(`/planner/topic-schedule?day=${day}`))
        ])
        return {
          statuses: [planner.status, progress.status, ...schedule.map((r) => r.status)],
          committed: planner.body.committed_today,
          xp: progress.body.xp_total,
          schedule: schedule.map((r) => r.body)
        }
      },
      [start, unknown, revision]
    )
  const before = await snapshot()
  await startField.fill(start)
  await panel.getByLabel('Exam deadline date (excluded)', { exact: true }).fill(exam)
  await panel.getByLabel('Final revision buffer days', { exact: true }).fill('1')
  await panel.getByLabel('Review reserve per available day (minutes)', { exact: true }).fill('10')
  await panel.getByLabel('Find eligible microtheme', { exact: true }).fill(title)
  await panel.getByRole('checkbox', { name: new RegExp(`${title}$`) }).check()
  const generate = panel.getByRole('button', { name: 'Preview backward study plan', exact: true })
  check(
    'native backward planner requires explicit owner-estimated microtheme minutes',
    !(await generate.isEnabled())
  )
  await panel.getByLabel(`Remaining minutes for ${title}`, { exact: true }).fill('120')
  await panel.getByText('Optional one-day capacity overrides', { exact: true }).click()
  for (const [index, day] of [start, revision].entries()) {
    await panel.getByRole('button', { name: 'Add capacity override', exact: true }).click()
    await panel.getByLabel(`Override date ${index + 1}`, { exact: true }).fill(day)
    await panel.getByLabel(`Override minutes ${index + 1}`, { exact: true }).fill('60')
  }
  // All weekly defaults remain blank (unknown); only these two dates have capacity.
  await generate.click()
  const result = panel.getByRole('region', { name: 'Backward plan result', exact: true })
  await result.getByRole('heading', { name: 'Read-only plan preview', exact: true }).waitFor()
  check(
    'native backward planner shows exact workload and known-capacity shortfall (120 requested / 50 allocated / 70 shortfall)',
    (await result
      .getByText(`${title}: 50/120 min allocated · 70 min unallocated`, { exact: true })
      .isVisible()) &&
      (await result.getByText(/1 unknown days · 0 overbooked days/).isVisible()) &&
      (await result.getByText(/Exam day.*excluded/).isVisible()) &&
      (await result.getByRole('heading', { name: 'Weekly allocation', exact: true }).isVisible())
  )
  const unknownWeek = result.getByRole('button', { name: /Week of.*1 unknown/ })
  await unknownWeek.click()
  await result.getByText(`${unknown} · unknown`, { exact: true }).waitFor()
  check(
    'native backward planner exposes unknown capacity explicitly, without assuming zero',
    await result.getByText(/Capacity Unknown · Allocated 0m/).isVisible()
  )
  const revisionRow = result.getByText(`${revision} · revision-buffer`, { exact: true })
  if (!(await revisionRow.isVisible()))
    await result.getByRole('button', { name: /Week of.*1 revision days/ }).click()
  await revisionRow.waitFor()
  check(
    'native revision-buffer date appears separately, while exam date is excluded',
    (await revisionRow.isVisible()) &&
      (await result.getByText(new RegExp(`^${exam} ·`)).count()) === 0
  )
  check(
    'native backward planner has no commit control and leaves retained planner, topic schedule and XP unchanged',
    before.statuses.every((s) => s === 200) &&
      JSON.stringify(before) === JSON.stringify(await snapshot()) &&
      (await result.getByRole('button', { name: /commit|save plan|apply plan/i }).count()) === 0
  )
  await panel.getByLabel(`Remaining minutes for ${title}`, { exact: true }).fill('121')
  check(
    'native backward planner invalidates preview as soon as owner workload changes',
    !(await result.isVisible())
  )
  await panel.getByRole('button', { name: 'Close backward planner', exact: true }).click()
  await win.getByRole('button', { name: 'Exam horizon preview', exact: true }).click()
}
