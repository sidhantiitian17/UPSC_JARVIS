/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// Called after the existing native theme fixture restores the disposable profile to legacy.
export async function modsLocaleSmoke(win, check) {
  const get = (path) => win.evaluate((p) => window.jarvis.api({ method: 'GET', path: p }), path)
  const lang = (control) => control.getAttribute('lang')
  const english = win.getByRole('navigation', { name: 'Main', exact: true })
  const hindi = win.getByRole('navigation', { name: 'मुख्य नेविगेशन', exact: true })
  const preview = win.getByRole('region', { name: 'Review proposed change' })
  const apply = preview.getByRole('button', { name: 'Apply exact change' })
  const confirm = async (
    region = preview,
    checkbox = 'I approve these exact experience changes',
    action = apply
  ) => {
    await region.getByRole('checkbox', { name: checkbox, exact: true }).check()
    await action.click()
    await region.waitFor({ state: 'detached' })
  }
  const before = await get('/mods')
  if (before.status !== 200 || before.body.profile.locale !== 'en' || before.body.pending !== null)
    throw Error('Native locale fixture requires restored English profile')
  const englishLabels = await english
    .getByRole('link')
    .evaluateAll((links) =>
      links.map((link) => [link.getAttribute('href'), link.getAttribute('aria-label'), link.lang])
    )
  const beforeReview = await get('/review/weekly')
  const beforeXp = await get('/gamification/progress')
  await win.getByRole('button', { name: /Preview Hindi controls/ }).click()
  await preview.waitFor()
  const pending = await get('/mods')
  check(
    'native Hindi locale owner preview does not change live English controls before approval',
    pending.status === 200 &&
      pending.body.profile.locale === 'en' &&
      pending.body.pending?.after.locale === 'hi' &&
      pending.body.pending.before.locale === 'en' &&
      (await apply.isDisabled()) &&
      (await english.isVisible()) &&
      (await hindi.count()) === 0
  )
  await confirm()
  await hindi.waitFor()
  const committed = await get('/mods')
  const hindiLabels = await hindi
    .getByRole('link')
    .evaluateAll((links) =>
      links.map((link) => [link.getAttribute('href'), link.getAttribute('aria-label'), link.lang])
    )
  check(
    'native approved Hindi locale changes all core navigation labels, not their route identifiers',
    committed.status === 200 &&
      committed.body.profile.locale === 'hi' &&
      committed.body.pending === null &&
      (await lang(hindi)) === 'hi' &&
      hindiLabels.length === englishLabels.length &&
      hindiLabels.every(
        (label, i) =>
          label[0] === englishLabels[i][0] && label[1] !== englishLabels[i][1] && label[2] === 'hi'
      )
  )
  await hindi.getByRole('link', { name: 'आज', exact: true }).click()
  const today = win.getByRole('heading', { name: 'आज', level: 1, exact: true })
  await today.waitFor()
  const plan = win.getByRole('heading', { name: 'आज की योजना', exact: true })
  const planAction = win.getByRole('button', { name: 'योजना बनाएँ', exact: true })
  await plan.waitFor()
  check(
    'native Today and planner core labels are Hindi with correct language tags on original Today route',
    (await lang(today)) === 'hi' &&
      (await lang(plan)) === 'hi' &&
      (await lang(planAction)) === 'hi' &&
      (await win.getByRole('spinbutton', { name: 'उपलब्ध घंटे', exact: true }).isVisible()) &&
      (await win.evaluate(() => location.hash)) === '#/today'
  )
  const evening = win.getByRole('region', { name: 'शाम का दोहराव पूर्वावलोकन', exact: true })
  const eveningToggle = evening.getByRole('button', {
    name: 'शाम का दोहराव पूर्वावलोकन',
    exact: true
  })
  await eveningToggle.click()
  const eveningReview = evening.getByRole('button', { name: 'सामान्य दोहराव खोलें', exact: true })
  await eveningReview.waitFor()
  check(
    'native Hindi evening preview expands through the localized controls, not English fallbacks',
    (await eveningToggle.getAttribute('aria-expanded')) === 'true' &&
      (await eveningReview.isVisible()) &&
      (await win.getByRole('region', { name: 'Evening review preview', exact: true }).count()) ===
        0 &&
      (await evening.getByRole('button', { name: 'Open normal Review', exact: true }).count()) === 0
  )
  await eveningReview.click()
  const review = win.getByRole('region', { name: 'पुनरावृत्ति', exact: true })
  const reviewHeading = review.getByRole('heading', { name: 'पुनरावृत्ति', exact: true })
  await reviewHeading.waitFor()
  // Review may legitimately have no due cards after the preceding natural-eligibility rating.
  // If there is an eligible card, the app must show its exact original source question.
  const queue = await get('/review/queue')
  if (queue.status !== 200) throw Error('Review queue unavailable in locale fixture')
  const original = queue.body[0]
  if (original) await review.getByText(original.stem, { exact: true }).waitFor()
  else
    await review
      .getByText('अभी कोई कार्ड बाकी नहीं है। अगली स्मरण जाँच के बाद आएँ।', { exact: true })
      .waitFor()
  check(
    'native Hindi Review uses original Today route and preserves due source question or honest empty state',
    (await lang(reviewHeading)) === 'hi' &&
      (await win.evaluate(() => location.hash)) === '#/today' &&
      (original
        ? await review.getByText(original.stem, { exact: true }).isVisible()
        : await review
            .getByText('अभी कोई कार्ड बाकी नहीं है। अगली स्मरण जाँच के बाद आएँ।', { exact: true })
            .isVisible())
  )
  await hindi.getByRole('link', { name: 'अध्ययन', exact: true }).click()
  const studyHeading = win.getByRole('heading', { name: 'अध्ययन', exact: true })
  await studyHeading.waitFor()
  const originalBook = win.getByRole('button', { name: 'e2e-polity खोलें', exact: true })
  await originalBook.waitFor()
  check(
    'native Hindi library controls preserve the original source title',
    (await studyHeading.isVisible()) &&
      (await originalBook.textContent()) === 'e2e-polity' &&
      (await win.evaluate(() => location.hash)) === '#/study'
  )
  await originalBook.click()
  await win.getByRole('region', { name: 'PDF page viewer' }).waitFor()
  const readerPage = win.getByRole('spinbutton', { name: 'पृष्ठ संख्या', exact: true })
  const readerFit = win.getByRole('button', { name: 'चौड़ाई फ़िट करें', exact: true })
  // The viewer region is unconditional; the Reader initially renders its localized placeholder
  // title while getDocumentInfo loads. Wait for the exact source heading, not the empty viewer.
  const sourceHeading = win.getByRole('heading', { name: 'e2e-polity', exact: true })
  await sourceHeading.waitFor()
  const readerEvidence = {
    sourceTitle: await sourceHeading.textContent(),
    sourceVisible: await sourceHeading.isVisible(),
    pageLanguage: await lang(readerPage),
    fitLanguage: await lang(readerFit),
    route: await win.evaluate(() => location.hash)
  }
  check(
    'native Hindi reader controls preserve the original source title and study route',
    readerEvidence.sourceTitle === 'e2e-polity' &&
      readerEvidence.sourceVisible &&
      readerEvidence.pageLanguage === 'hi' &&
      readerEvidence.fitLanguage === 'hi' &&
      readerEvidence.route === '#/study',
    JSON.stringify(readerEvidence)
  )
  await hindi.getByRole('link', { name: 'सेटिंग्स', exact: true }).click()
  await win.getByRole('button', { name: 'मॉड्स खोलें', exact: true }).click()
  await win
    .getByRole('button', { name: 'अंग्रेज़ी नियंत्रणों का पूर्वावलोकन', exact: true })
    .waitFor()
  const reread = await get('/mods')
  check(
    'native committed Hindi preference survives navigation and reopening Settings',
    reread.status === 200 &&
      reread.body.revision === committed.body.revision &&
      reread.body.profile.locale === 'hi' &&
      (await win
        .getByRole('button', { name: 'हिन्दी नियंत्रणों का पूर्वावलोकन (हिन्दी)', exact: true })
        .isDisabled())
  )
  await win.getByLabel('मॉड कमांड', { exact: true }).fill('/mods undo')
  await win.getByRole('button', { name: 'कमांड का पूर्वावलोकन', exact: true }).click()
  const hindiPreview = win.getByRole('region', {
    name: 'प्रस्तावित बदलाव की समीक्षा करें',
    exact: true
  })
  const hindiApply = hindiPreview.getByRole('button', { name: 'सटीक बदलाव लागू करें', exact: true })
  await hindiPreview.waitFor()
  const undo = await get('/mods')
  check(
    'native Undo preview still leaves Hindi controls until separately approved',
    undo.status === 200 &&
      undo.body.pending?.after.locale === 'en' &&
      undo.body.profile.locale === 'hi' &&
      (await hindi.isVisible()) &&
      (await hindiApply.isDisabled())
  )
  await confirm(hindiPreview, 'मैं ठीक इन्हीं बदलावों को स्वीकार करता हूँ', hindiApply)
  await english.waitFor()
  await win.getByRole('button', { name: 'Preview English controls', exact: true }).waitFor()
  check(
    'native Undo also restores English Mods controls',
    await win.getByRole('button', { name: 'Preview English controls', exact: true }).isDisabled()
  )
  const restored = await get('/mods')
  const restoredLabels = await english
    .getByRole('link')
    .evaluateAll((links) =>
      links.map((link) => [link.getAttribute('href'), link.getAttribute('aria-label'), link.lang])
    )
  const afterReview = await get('/review/weekly')
  const afterXp = await get('/gamification/progress')
  check(
    'native explicit Undo restores exact English profile and navigation without review or XP effects',
    restored.status === 200 &&
      restored.body.pending === null &&
      JSON.stringify(restored.body.profile) === JSON.stringify(before.body.profile) &&
      JSON.stringify(restoredLabels) === JSON.stringify(englishLabels) &&
      beforeReview.status === 200 &&
      afterReview.status === 200 &&
      beforeReview.body.logged_updates === afterReview.body.logged_updates &&
      beforeXp.status === 200 &&
      afterXp.status === 200 &&
      beforeXp.body.xp_total === afterXp.body.xp_total
  )
}
