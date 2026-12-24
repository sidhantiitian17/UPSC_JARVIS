/* eslint-disable @typescript-eslint/explicit-function-return-type -- native JS smoke helper */
import { cpSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const headline = 'Fictional local study headline'
const url = 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001'
const day = '2027-01-01'
const fixturePath = [
  { node_id: 'e2e.ca', title: 'Synthetic edition study fixture', kind: 'paper' },
  { node_id: 'e2e.ca.subject', title: 'Synthetic edition subject', kind: 'subject' },
  { node_id: 'e2e.ca.subject.topic', title: 'Synthetic edition topic', kind: 'topic' },
  {
    node_id: 'e2e.ca.subject.topic.microtheme',
    title: 'Synthetic edition lineage microtheme',
    kind: 'microtheme'
  }
]
const target = fixturePath.at(-1)

// The production syllabus is all unreviewed. Copy it unchanged and add one
// unmistakably fictional reviewed row for the disposable profile only.
export function prepareCaEditionFixture(root, userData) {
  const copy = path.join(userData, 'synthetic-syllabus')
  cpSync(path.resolve(root, '../../config/syllabus'), copy, { recursive: true })
  let child = null
  for (const item of [...fixturePath].reverse()) {
    child = {
      id: item.node_id,
      title: item.title,
      kind: item.kind,
      source: 'owner',
      reviewed: true,
      ...(child ? { children: [child] } : {})
    }
  }
  // JSON is a valid YAML subset; no new parser/dependency in the smoke harness.
  writeFileSync(
    path.join(copy, 'e2e-ca-edition.yaml'),
    JSON.stringify({ version: 1, nodes: [child] })
  )
  return copy
}

export async function caEditionSmoke(win, localLinks, check) {
  const publisher = []
  const observe = (request) => {
    if (/\bpib\.gov\.in\b/i.test(request.url())) publisher.push(request.url())
  }
  win.on('request', observe)
  const snapshot = () =>
    win.evaluate(async (date) => {
      const get = (path) => window.jarvis.api({ method: 'GET', path })
      const [brief, tree, coverage, progress] = await Promise.all([
        get('/current-affairs/study-brief?day=' + date),
        get('/syllabus/tree'),
        get('/coverage/nodes'),
        get('/gamification/progress')
      ])
      return { brief, tree, coverage, progress }
    }, day)
  const entry = (state) =>
    state.brief.body.groups
      .flatMap((group) => group.items)
      .find((item) => item.title === headline && item.url === url)
  const tag = (state) => entry(state)?.microthemes.find((item) => item.node_id === target.node_id)
  try {
    const before = await snapshot()
    let children = before.tree.body
    const existingPath = fixturePath.map((expected) => {
      const node = children.find((value) => value.id === expected.node_id)
      children = node?.children ?? []
      return node?.reviewed === true && node.title === expected.title && node.kind === expected.kind
    })
    check(
      'native CA edition fixture is genuinely loaded and initially has no verified edition',
      before.brief.status === 200 &&
        before.tree.status === 200 &&
        before.brief.body.edition_verified_count === 0 &&
        existingPath.every(Boolean)
    )
    await localLinks.getByLabel('Search your local study material').fill(target.title)
    await localLinks.getByRole('button', { name: 'Search local material' }).click()
    const suggestion = localLinks.getByRole('listitem').filter({
      has: win.getByText(target.title, { exact: true })
    })
    await suggestion.getByRole('button', { name: 'Link syllabus topic' }).click()
    await suggestion.getByText('Saved by you', { exact: true }).waitFor()
    const brief = win.getByRole('region', { name: 'Daily microtheme study brief' })
    await brief.getByLabel('Brief publication date (IST)').fill(day)
    const load = async () => {
      await brief.getByRole('button', { name: 'Load study brief', exact: true }).click()
      await brief.getByRole('region', { name: 'Edition review for ' + target.title }).waitFor()
    }
    const review = brief.getByRole('region', { name: 'Edition review for ' + target.title })
    const verified = review.getByText(/Owner reconfirmed the current loaded local edition/)
    await load()
    const linked = await snapshot()
    check(
      'native explicit stored microtheme link remains pending before edition review',
      linked.brief.status === 200 &&
        tag(linked)?.edition.edition_verified === false &&
        (await review.getByText(/Pending edition reconfirmation/).isVisible()) &&
        (await verified.count()) === 0
    )
    const confirm = async () => {
      await review
        .getByRole('button', { name: 'Preview current edition for ' + target.title })
        .click()
      const preview = review.getByRole('region', {
        name: 'Exact edition preview for ' + target.title
      })
      await preview.waitFor()
      const pathItems = await preview.getByRole('listitem').allTextContents()
      const expected = fixturePath.map((node) => `${node.title} (${node.kind}; ${node.node_id})`)
      const confirmButton = preview.getByRole('button', { name: 'Confirm current edition' })
      const pending = await snapshot()
      const digests = await preview.locator('dd.font-mono').allTextContents()
      check(
        'native edition preview binds exact synthetic source, lineage and pending badge',
        (await preview.getByText(url, { exact: true }).isVisible()) &&
          (await preview
            .getByText(`${entry(pending).source_name} · ${headline}`, { exact: true })
            .isVisible()) &&
          (await preview
            .getByText(`${entry(pending).published_at} · Owner-supplied snapshot`, { exact: true })
            .isVisible()) &&
          JSON.stringify(pathItems) === JSON.stringify(expected) &&
          digests.length === 3 &&
          digests.every((value) => /^[a-f0-9]{64}$/.test(value)) &&
          tag(pending)?.edition.edition_verified === false &&
          (await confirmButton.isDisabled()) &&
          (await verified.count()) === 0
      )
      await preview
        .getByRole('checkbox', {
          name: 'I reviewed this exact saved source and local ontology path'
        })
        .check()
      await confirmButton.click()
      await preview.waitFor({ state: 'detached' })
      await load()
      await verified.waitFor()
    }
    await confirm()
    const confirmed = await snapshot()
    check(
      'native explicit edition confirmation is verified after reload without credit',
      confirmed.brief.status === 200 &&
        tag(confirmed)?.edition.edition_verified === true &&
        tag(confirmed)?.edition.status === 'owner_reconfirmed_current_loaded_edition' &&
        confirmed.brief.body.edition_verified_count === 1 &&
        before.coverage.status === 200 &&
        confirmed.coverage.status === 200 &&
        before.progress.status === 200 &&
        confirmed.progress.status === 200 &&
        JSON.stringify(before.coverage.body) === JSON.stringify(confirmed.coverage.body) &&
        before.progress.body.xp_total === confirmed.progress.body.xp_total
    )
    await review.getByRole('button', { name: 'Review revocation for ' + target.title }).click()
    const revoke = review.getByRole('region', {
      name: 'Review edition revocation for ' + target.title
    })
    const revokeButton = revoke.getByRole('button', { name: 'Revoke edition confirmation' })
    check(
      'native edition revocation requires separate explicit consent',
      await revokeButton.isDisabled()
    )
    await revoke
      .getByRole('checkbox', { name: 'I confirm revocation of this saved edition receipt' })
      .check()
    await revokeButton.click()
    await revoke.waitFor({ state: 'detached' })
    await load()
    const revoked = await snapshot()
    check(
      'native edition revocation keeps stored link and returns pending without coverage or XP',
      tag(revoked)?.edition.edition_verified === false &&
        revoked.brief.body.edition_verified_count === 0 &&
        (await review.getByText(/Pending edition reconfirmation/).isVisible()) &&
        JSON.stringify(before.coverage.body) === JSON.stringify(revoked.coverage.body) &&
        before.progress.body.xp_total === revoked.progress.body.xp_total &&
        publisher.length === 0
    )
    // Leave a synthetic historical confirmation plus a fresh pending proposal in
    // the live profile. The subsequent existing backup/export/restore gate
    // validates scrubbed snapshots, including the non-portable active roster
    // and proposal fields. No direct claim about restored UI is made here.
    await confirm()
    await review
      .getByRole('button', { name: 'Preview current edition for ' + target.title })
      .click()
    await review
      .getByRole('region', { name: 'Exact edition preview for ' + target.title })
      .waitFor()
    check(
      'native synthetic confirmation and fresh pending preview present for backup scrub gate',
      tag(await snapshot())?.edition.edition_verified === true
    )
  } finally {
    win.off('request', observe)
  }
}
