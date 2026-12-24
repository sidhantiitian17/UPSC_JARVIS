/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// All title/deadline values are fictional test metadata; the allowlisted official-domain
// locators are merely strings. No official site is visited or actual notice retrieved.
export async function upscNoticeSmoke(win, check) {
  const path = '/current-affairs/upsc-notices'
  const get = (route) => win.evaluate((p) => window.jarvis.api({ method: 'GET', path: p }), route)
  const before = await get(path)
  if (
    before.status !== 200 ||
    before.body.items.length !== 0 ||
    before.body.live_fetch_enabled !== false
  )
    throw Error('Notice fixture requires empty disposable register, not unrelated saved notices')
  const [planBefore, xpBefore] = await Promise.all([
    get('/planner/status'),
    get('/gamification/progress')
  ])
  const external = []
  const observe = (request) => {
    if (
      /^https?:\/\//i.test(request.url()) &&
      !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(request.url())
    )
      external.push(request.url())
  }
  const date = (offset) => {
    const day = new Date(before.body.as_of_ist.slice(0, 10) + 'T00:00:00Z')
    day.setUTCDate(day.getUTCDate() + offset)
    return day.toISOString().slice(0, 10)
  }
  const title = 'Fictional private native notice fixture — not an official deadline'
  const locators = [
    'https://www.upsc.gov.in/exam-notification/',
    'https://www.upsc.gov.in/active-examinations/'
  ]
  const card = win.getByRole('region', { name: 'UPSC notice snapshots', exact: true })
  win.on('request', observe)
  try {
    await win
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('link', { name: 'Today', exact: true })
      .click()
    await card
      .getByText(/0 saved · 0 saved deadline cue\(s\) · 0 conflicting record\(s\)/)
      .waitFor()
    await card.getByRole('button', { name: 'Manage notice snapshots', exact: true }).click()
    const save = card.getByRole('button', { name: 'Save notice snapshot', exact: true })
    const permit = card.getByRole('checkbox', { name: /I reviewed this public official locator/ })
    const fill = async (url, offset) => {
      await card.getByLabel('Notice title', { exact: true }).fill(title)
      await card.getByLabel('Official HTTPS locator', { exact: true }).fill(url)
      await card.getByLabel('Deadline date (optional)', { exact: true }).fill(date(offset))
    }
    await fill(locators[0], 3)
    check(
      'native notice fixture requires owner review; no unconfirmed saved metadata',
      !(await save.isEnabled()) && (await get(path)).body.items.length === 0
    )
    await permit.check()
    await save.click()
    await card.getByText('Saved owner-reviewed snapshot.', { exact: true }).waitFor()
    const first = await get(path)
    const firstItem = first.body.items[0]
    check(
      'native notice import displays exact owner metadata and unknown deadline time, not a live official notice',
      first.status === 200 &&
        first.body.items.length === 1 &&
        first.body.live_fetch_enabled === false &&
        first.body.revision !== before.body.revision &&
        firstItem.title === title &&
        firstItem.source_url === locators[0] &&
        firstItem.deadline_date === date(3) &&
        firstItem.deadline_time_ist === null &&
        firstItem.provenance === 'owner_supplied_official_locator' &&
        firstItem.cue === 'due-soon' &&
        (await card.getByText(/Owner metadata is not a live official feed/).isVisible()) &&
        (await card.getByText(/Deadline: .*\(time unknown\)/).isVisible())
    )
    await card.getByRole('button', { name: 'Close notice tracker', exact: true }).click()
    check(
      'native collapsed tracker shows owner deadline cue without inventing time',
      await card
        .getByText(
          title +
            ' · ' +
            date(3) +
            ' (time unknown). Saved deadline is approaching. Recheck official dates.',
          { exact: true }
        )
        .isVisible()
    )
    await card.getByRole('button', { name: 'Manage notice snapshots', exact: true }).click()
    await fill(locators[1], 5)
    check(
      'native changed metadata requires separately approved second import',
      !(await save.isEnabled())
    )
    await permit.check()
    await save.click()
    await card
      .getByText(/2 saved · 0 saved deadline cue\(s\) · 2 conflicting record\(s\)/)
      .waitFor()
    const conflict = await get(path)
    check(
      'native conflicting owner snapshots suppress deadline cues rather than silently choosing one',
      conflict.status === 200 &&
        conflict.body.items.length === 2 &&
        conflict.body.items.every(
          (item) =>
            item.title === title &&
            item.cue === 'conflicting-snapshot' &&
            item.days_until_deadline === null
        ) &&
        (await card.getByText(/Conflicting saved metadata\. Review official sources/).count()) ===
          2 &&
        (await card.getByText(/Saved deadline is approaching/).count()) === 0
    )
    // Scope removal to the exact saved locator row; do not click any external URL.
    const row = (url) =>
      card
        .getByRole('link', { name: 'Open saved official-domain locator', exact: true })
        .and(card.locator('a[href="' + url + '"]'))
        .locator('..')
    await row(locators[1]).getByRole('button', { name: 'Remove saved notice', exact: true }).click()
    check(
      'native selecting removal alone preserves both snapshots',
      (await get(path)).body.items.length === 2
    )
    await row(locators[1]).getByRole('button', { name: 'Keep record', exact: true }).click()
    await row(locators[1]).getByRole('button', { name: 'Remove saved notice', exact: true }).click()
    await row(locators[1]).getByRole('button', { name: 'Confirm removal', exact: true }).click()
    await card
      .getByText(/1 saved · 1 saved deadline cue\(s\) · 0 conflicting record\(s\)/)
      .waitFor()
    const resolved = await get(path)
    check(
      'native exact confirmed removal resolves only the conflicting fictional row',
      resolved.status === 200 &&
        resolved.body.items.length === 1 &&
        resolved.body.items[0].id === firstItem.id &&
        resolved.body.items[0].cue === 'due-soon'
    )
    await row(locators[0]).getByRole('button', { name: 'Remove saved notice', exact: true }).click()
    await row(locators[0]).getByRole('button', { name: 'Confirm removal', exact: true }).click()
    await card
      .getByText(/0 saved · 0 saved deadline cue\(s\) · 0 conflicting record\(s\)/)
      .waitFor()
    const after = await get(path)
    const [planAfter, xpAfter] = await Promise.all([
      get('/planner/status'),
      get('/gamification/progress')
    ])
    check(
      'native owner notice cleanup preserves empty register, committed plan and XP, with no observed renderer external requests',
      after.status === 200 &&
        after.body.items.length === 0 &&
        after.body.live_fetch_enabled === false &&
        planBefore.status === 200 &&
        planAfter.status === 200 &&
        JSON.stringify(planBefore.body.committed_today) ===
          JSON.stringify(planAfter.body.committed_today) &&
        xpBefore.status === 200 &&
        xpAfter.status === 200 &&
        xpBefore.body.xp_total === xpAfter.body.xp_total &&
        external.length === 0
    )
  } finally {
    win.off('request', observe)
  }
}
