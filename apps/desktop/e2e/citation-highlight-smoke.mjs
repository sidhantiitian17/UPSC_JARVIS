/* eslint-disable @typescript-eslint/explicit-function-return-type -- native JS smoke helper */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

// Only the caller's disposable profile and synthetic PDF, never a user's book.
// The fixture puts a multiline exact quotation well below the top of page 1.
export async function citationHighlightSmoke(win, userData, tinyPdf, check) {
  const title = 'e2e-zenith-citation'
  const sourceLines = [
    'Fictional zenith passage has one exact source.',
    'The second invented zenith line is likewise unique.'
  ]
  const source = path.join(userData, title + '.pdf')
  const other = path.join(userData, 'e2e-zenith-other.pdf')
  const disjointTitle = 'e2e-zenith-disjoint'
  const disjoint = path.join(userData, disjointTitle + '.pdf')
  const disjointLines = ['An invented zenith opening.', 'A separate fictional zenith closing.']
  writeFileSync(
    source,
    tinyPdf([...Array(37).fill(''), ...sourceLines], ['An isolated second page has no quote.'])
  )
  writeFileSync(other, tinyPdf(['A different invented zenith passage for comparison.']))
  writeFileSync(disjoint, tinyPdf([disjointLines[0], ...Array(25).fill(''), disjointLines[1]]))
  const added = await win.evaluate(
    async (paths) => {
      const responses = []
      for (const path of paths) {
        responses.push(
          await window.jarvis.api({ method: 'POST', path: '/library/documents', body: { path } })
        )
      }
      return responses
    },
    [source, other, disjoint]
  )
  check(
    'synthetic citation fixture imported through real PDFium library',
    added.every((res) => res.status === 200) && added[0].body.page_count === 2
  )
  await win
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Study', exact: true })
    .click()
  const openCitation = async (bookTitle, lines) => {
    await win.getByRole('checkbox', { name: bookTitle, exact: true }).check()
    await win.getByRole('checkbox', { name: 'e2e-zenith-other', exact: true }).check()
    await win.getByLabel('Comparison topic or question').fill('zenith')
    await win.getByRole('button', { name: 'Compare selected books' }).click()
    // Select the nearest single-source card by its heading. No injected citation.
    const candidate = win
      .getByRole('heading', { name: bookTitle, exact: true, level: 3 })
      .locator('..')
    const row = candidate.locator('blockquote')
    await row.waitFor()
    check(
      `PDFium extracted exact fixture lines for ${bookTitle}`,
      (await row.textContent()).replace(/\s+/g, ' ').trim() === lines.join(' ')
    )
    await candidate.getByRole('button', { name: 'Recheck and open page 1', exact: true }).click()
  }
  await openCitation(title, sourceLines)
  const verified = win.getByRole('region', { name: 'Verified selected source' })
  await verified.getByText('Unique on-page text-layer match.', { exact: true }).waitFor()

  // Independent oracle: for our known full-line fixture strings, construct
  // native DOM Ranges on exactly matching text nodes. Verify the application
  // displayed precisely those native rectangles, with positive dimensions
  // inside the current page, not screenshot pixels or index offsets.
  const geometry = () =>
    win.evaluate((lines) => {
      const stage = document.querySelector('[data-testid="page-stage"]')
      const layer = stage?.querySelector('.textLayer')
      const viewport = document.querySelector('[aria-label="PDF page viewer"]')
      if (!stage || !layer || !viewport) return { ok: false }
      const page = stage.getBoundingClientRect()
      const view = viewport.getBoundingClientRect()
      const actual = Array.from(
        stage.querySelectorAll('[data-testid="citation-highlight-rect"]'),
        (node) => node.getBoundingClientRect()
      )
      const expected = []
      for (const line of lines) {
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
        const hits = []
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.textContent === line) hits.push(node)
        }
        if (hits.length !== 1)
          return { ok: false, reason: 'fixture line is not one unique text node' }
        const range = document.createRange()
        range.selectNodeContents(hits[0])
        expected.push(...Array.from(range.getClientRects()))
      }
      const near = (a, b) => Math.abs(a - b) <= 1
      const rectOk = (r) =>
        r.width > 0 &&
        r.height > 0 &&
        r.left >= page.left - 1 &&
        r.right <= page.right + 1 &&
        r.top >= page.top - 1 &&
        r.bottom <= page.bottom + 1
      return {
        ok:
          actual.length === expected.length &&
          actual.length >= 2 &&
          expected.every(rectOk) &&
          actual.every(
            (a, i) =>
              rectOk(a) &&
              ['left', 'top', 'width', 'height'].every((k) => near(a[k], expected[i][k]))
          ),
        scrollTop: viewport.scrollTop,
        quoteVisible:
          actual.length > 0 && actual[0].bottom > view.top && actual[0].top < view.bottom,
        pageWidth: page.width,
        totalRects: actual.length
      }
    }, sourceLines)
  const first = await geometry()
  check(
    'native citation rectangles match real DOM ranges and local reader scroll exposes the quote',
    first.ok && first.scrollTop > 0 && first.quoteVisible,
    JSON.stringify(first)
  )
  // Changing zoom invalidates the old page stage and measures the new layout.
  const width = first.pageWidth
  await win.getByRole('button', { name: 'Zoom in' }).click()
  await win.waitForFunction((oldWidth) => {
    const stage = document.querySelector('[data-testid="page-stage"]')
    return (
      stage &&
      Math.abs(stage.getBoundingClientRect().width - oldWidth) > 1 &&
      stage.querySelector('[data-testid="citation-highlight-rect"]')
    )
  }, width)
  await verified.getByText('Unique on-page text-layer match.', { exact: true }).waitFor()
  const zoomed = await geometry()
  check(
    'native zoom rerender remeasures exact text-layer geometry',
    zoomed.ok && Math.abs(zoomed.pageWidth - width) > 1,
    JSON.stringify(zoomed)
  )
  await win.getByRole('button', { name: 'Next page' }).click()
  await win.waitForFunction(() =>
    document.querySelector('.textLayer')?.textContent?.includes('isolated second page')
  )
  check(
    'native navigation removes source quote and old page overlay',
    (await verified.count()) === 0 &&
      (await win.getByTestId('citation-highlight-rect').count()) === 0
  )
  await win.getByRole('button', { name: 'Back to library' }).click()

  // The index can collapse distant paragraphs into one lexical passage.
  // Actual PDF.js DOM text and layout must still reject a disjoint overlay.
  await openCitation(disjointTitle, disjointLines)
  await verified
    .getByText('Verified quote; on-page text match unavailable.', { exact: true })
    .waitFor()
  const separated = await win.evaluate((lines) => {
    const layer = document.querySelector('.textLayer')
    if (!layer) return false
    const spans = Array.from(layer.querySelectorAll('span'))
    const hits = lines.map((line) => spans.filter((span) => span.textContent === line))
    if (hits.some((group) => group.length !== 1)) return false
    const [a, b] = hits.map((group) => group[0].getBoundingClientRect())
    return a.height > 0 && b.height > 0 && b.top - a.top > 3 * Math.max(a.height, b.height)
  }, disjointLines)
  check(
    'native widely separated text fragments abstain despite an exact verified quotation',
    separated &&
      (await win.getByTestId('citation-highlight-rect').count()) === 0 &&
      (await verified.locator('blockquote').textContent()).replace(/\s+/g, ' ').trim() ===
        disjointLines.join(' ')
  )
  await win.getByRole('button', { name: 'Back to library' }).click()
}
