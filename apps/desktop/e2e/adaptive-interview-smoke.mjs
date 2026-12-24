/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
// The disposable profile's genuine recorded signals determine whether personalization is
// available. All answers are fictional owner test text, never real applicant information.
export async function adaptiveInterviewSmoke(win, check) {
  const get = (route) => win.evaluate((p) => window.jarvis.api({ method: 'GET', path: p }), route)
  const receipts = async () => {
    const [stats, weekly, xp] = await Promise.all([
      get('/review/stats'),
      get('/review/weekly'),
      get('/gamification/progress')
    ])
    return {
      statuses: [stats.status, weekly.status, xp.status],
      total: stats.body.total_cards,
      reviewed: stats.body.reviewed_today,
      logged: weekly.body.logged_updates,
      xp: xp.body.xp_total
    }
  }
  const external = []
  const observe = (request) => {
    if (
      /^https?:\/\//i.test(request.url()) &&
      !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(request.url())
    )
      external.push(request.url())
  }
  win.on('request', observe)
  try {
    const before = await receipts()
    await win
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('link', { name: 'Interview', exact: true })
      .click()
    const panel = win.getByRole('region', { name: 'Adaptive interview panel', exact: true })
    const start = panel.getByRole('button', { name: 'Start adaptive panel', exact: true })
    // The adaptive panel is deliberately opt-in beside the classic Interview Room.
    // Navigate to the real screen, then explicitly choose the adaptive mode.
    try {
      await win.getByRole('heading', { name: 'Interview Room', exact: true }).waitFor()
      const openAdaptive = win.getByRole('button', {
        name: 'Open adaptive two-way panel',
        exact: true
      })
      await openAdaptive.click()
      await panel.waitFor()
      await start.waitFor()
    } catch (failure) {
      const state = await win.evaluate(() => ({
        route: location.hash,
        interviewHeading: Array.from(document.querySelectorAll('h1')).some(
          (h) => h.textContent === 'Interview Room'
        ),
        region: !!document.querySelector('[aria-label="Adaptive interview panel"]'),
        controls: Array.from(document.querySelectorAll('button'))
          .filter((b) =>
            [
              'Open adaptive two-way panel',
              'Leave adaptive panel (clears transcript)',
              'Start adaptive panel'
            ].includes(b.textContent.trim())
          )
          .map((b) => ({
            label: b.textContent.trim(),
            expanded: b.getAttribute('aria-expanded'),
            disabled: b.disabled
          })),
        privacyBlocked: document.body.textContent.includes(
          'Private interview panel cleared pending privacy verification.'
        )
      }))
      check('native Interview Room explicitly mounts adaptive mode', false, JSON.stringify(state))
      throw failure
    }
    check(
      'native interview requires explicit source or general-practice selection',
      !(await start.isEnabled())
    )
    await panel.getByRole('button', { name: 'Load recent study signals', exact: true }).click()
    const denominators = panel.getByText('Evidence mapping denominators', { exact: true })
    await denominators.waitFor()
    await denominators.click()
    const labels = {
      checked_study: 'Checked study',
      pyq_mistakes: 'PYQ mistakes',
      due_reviews: 'Due review cards (current queue)',
      mains_submissions: 'Mains submissions',
      reviewed_ca:
        'Owner-marked reviewed CA headlines (retained reading window; not quiz/article accuracy)'
    }
    // The UI's fresh snapshot must expose the real mapping denominators; no fabricated studied tag.
    // Read after mount because naturally due work can change while earlier smoke runs.
    const context = await get('/interview/context')
    if (context.status !== 200) throw Error('Native interview context unavailable')
    const evidenceKinds = Object.keys(labels).sort()
    const observedKinds = context.body.evidence.map((item) => item.kind).sort()
    check(
      'native interview context includes exactly all five typed evidence denominators',
      JSON.stringify(evidenceKinds) === JSON.stringify(observedKinds) &&
        context.body.evidence.every(
          (item) =>
            Number.isSafeInteger(item.observed) &&
            Number.isSafeInteger(item.mapped) &&
            Number.isSafeInteger(item.unmapped) &&
            item.observed >= 0 &&
            item.mapped >= 0 &&
            item.unmapped >= 0 &&
            item.observed === item.mapped + item.unmapped
        ),
      JSON.stringify(context.body.evidence)
    )
    const topic = context.body.topics[0] ?? null
    const title = topic?.title ?? 'General public-service practice'
    for (const e of context.body.evidence)
      await panel
        .getByText(
          labels[e.kind] +
            ': ' +
            e.mapped +
            '/' +
            e.observed +
            ' mapped, ' +
            e.unmapped +
            ' unmapped',
          { exact: true }
        )
        .waitFor()
    const caEvidence = context.body.evidence.find((item) => item.kind === 'reviewed_ca')
    check(
      'native reviewed CA denominator uses actual retained owner-reading evidence with no invented topic',
      !!caEvidence &&
        (await panel
          .getByText(
            labels.reviewed_ca +
              ': ' +
              caEvidence.mapped +
              '/' +
              caEvidence.observed +
              ' mapped, ' +
              caEvidence.unmapped +
              ' unmapped',
            { exact: true }
          )
          .isVisible()) &&
        (caEvidence.mapped !== 0 ||
          context.body.topics.every(
            (t) => !t.signals.some((signal) => signal.kind === 'reviewed_ca')
          )),
      JSON.stringify(caEvidence)
    )
    if (topic) {
      const label =
        topic.title + ' ' + topic.signals.map((s) => labels[s.kind] + ': ' + s.count).join(' · ')
      await panel.getByRole('checkbox', { name: label, exact: true }).check()
    } else {
      await panel
        .getByText('No mapped study signals available for this snapshot.', { exact: true })
        .waitFor()
      await panel
        .getByRole('checkbox', {
          name: 'General local practice, without tracked topic personalization',
          exact: true
        })
        .check()
    }
    await start.click()
    await panel.getByRole('heading', { name: 'Question 1 of 10', exact: true }).waitFor()
    const firstPrompt = topic?.signals.some((s) => s.kind === 'pyq_mistakes')
      ? 'Explain a concept you previously found difficult. Which distinction matters most?'
      : topic?.signals.some((s) => s.kind === 'due_reviews')
        ? 'Recall one central idea from this topic. Explain it in your own words.'
        : topic?.signals.some((s) => s.kind === 'mains_submissions')
          ? 'Explain one public-policy question from this topic and its practical importance.'
          : topic?.signals.some((s) => s.kind === 'reviewed_ca')
            ? 'Discuss an issue from a headline you marked reviewed. Distinguish the reported claim from your own interpretation and what you would still check.'
            : 'Explain one important idea or public-service concern, and why it matters.'
    const first = title + ': ' + firstPrompt
    await panel.getByText(first, { exact: true }).waitFor()
    check(
      'native interview opens exact genuine mapped topic or explicit general fallback, without a mastery claim',
      (await panel
        .getByText(
          topic ? /Owner-selected topic practice/ : /General practice, no tracked personalization/
        )
        .isVisible()) &&
        (await panel.getByText(first, { exact: true }).isVisible()) &&
        (await panel.getByText(/Offline scripted panel/).isVisible()),
      JSON.stringify({
        topic: topic?.id ?? null,
        roster: context.body.roster_available,
        signals: topic?.signals ?? []
      })
    )
    const provider = await get('/interview/route')
    if (provider.status !== 200 || provider.body.status !== 'not_connected')
      throw Error('Native interview fixture must have no configured panel model')
    await panel.getByRole('button', { name: 'Check configured panel model', exact: true }).click()
    await panel.getByText(/Not connected\. No model request will be sent/).waitFor()
    check(
      'native unconfigured model cannot send a turn or silently activate a provider',
      (await panel
        .getByRole('button', { name: 'Send approved panel turn', exact: true })
        .count()) === 0
    )
    const speech = panel.getByRole('region', { name: 'Interview question speech', exact: true })
    const setup = await get('/speech/setup')
    if (setup.status !== 200 || setup.body?.key_set === true)
      throw Error('Native interview fixture must have no saved speech key')
    await speech
      .getByRole('button', { name: 'Read this interview question aloud', exact: true })
      .click()
    await speech.getByText(/No supported configured speech route with a key/).waitFor()
    check(
      'native speech remains unavailable without configured credentials, no audio or autoplay',
      (await speech
        .getByRole('button', { name: 'Generate approved question speech', exact: true })
        .count()) === 0 && (await speech.locator('audio').count()) === 0
    )
    await speech
      .getByRole('button', { name: 'Close and discard question speech', exact: true })
      .click()
    check(
      'native interview discloses typed-only microphone limitation, without starting capture',
      (await panel.getByText(/microphone input is not connected/).isVisible()) &&
        (await panel.locator('audio').count()) === 0
    )
    const answer = panel.getByLabel('Your private panel answer', { exact: true })
    const submit = panel.getByRole('button', {
      name: 'Submit & continue scripted panel',
      exact: true
    })
    check('native blank answer cannot advance interview', !(await submit.isEnabled()))
    const a = 'For example, a fictional district could publish a transparent service standard.'
    const b = 'I would check evidence before relying on that statement.'
    await answer.fill(a)
    await submit.click()
    await panel.getByRole('heading', { name: 'Question 2 of 10', exact: true }).waitFor()
    const second =
      title + ': What source or observable evidence would you check before relying on that claim?'
    const transcript = panel.getByRole('list', {
      name: 'Private interview transcript',
      exact: true
    })
    await panel.getByText(second, { exact: true }).waitFor()
    check(
      'native example-marked first answer causes evidence follow-up with exact retained Q&A',
      (await transcript.getByRole('listitem').count()) === 1 &&
        (await transcript.getByText(first, { exact: true }).isVisible()) &&
        (await transcript.getByText(a, { exact: true }).isVisible()) &&
        (await answer.inputValue()) === ''
    )
    await answer.fill(b)
    await submit.click()
    await panel.getByRole('heading', { name: 'Question 3 of 10', exact: true }).waitFor()
    const third =
      title + ': Give one concrete example. What does it show, and what does it not show?'
    await panel.getByText(third, { exact: true }).waitFor()
    check(
      'native evidence-marked second answer elicits different example follow-up without replacing prior transcript',
      (await transcript.getByRole('listitem').count()) === 2 &&
        (await transcript.getByText(first, { exact: true }).isVisible()) &&
        (await transcript.getByText(a, { exact: true }).isVisible()) &&
        (await transcript.getByText(second, { exact: true }).isVisible()) &&
        (await transcript.getByText(b, { exact: true }).isVisible()) &&
        (await answer.inputValue()) === ''
    )
    await panel
      .getByRole('button', { name: 'Finish and clear private transcript', exact: true })
      .click()
    await start.waitFor()
    const after = await receipts()
    check(
      'native finish clears private interview transcript, no review/XP effects or observed external renderer requests',
      (await transcript.count()) === 0 &&
        (await panel.getByText(a, { exact: true }).count()) === 0 &&
        (await panel.getByText(b, { exact: true }).count()) === 0 &&
        !(await start.isEnabled()) &&
        before.statuses.every((s) => s === 200) &&
        JSON.stringify(after) === JSON.stringify(before) &&
        external.length === 0,
      JSON.stringify({ before, after, externalCount: external.length })
    )
  } finally {
    win.off('request', observe)
  }
}
