/* eslint-disable @typescript-eslint/explicit-function-return-type -- native JS smoke helper */
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

export const askCitationCases = [
  {
    name: 'unique',
    quote: 'virelka quorin telmora',
    line: 'Context before virelka quorin telmora and context after.'
  },
  {
    name: 'duplicate',
    quote: 'tavira melsor navoji',
    line: 'Before tavira melsor navoji again tavira melsor navoji after.'
  },
  {
    name: 'disjoint',
    quote: 'norvala piranu textora',
    line: 'Before norvala piranu textora after. A distant context line.',
    lines: [
      'Before norvala piranu textora after.',
      ...Array(25).fill(''),
      'A distant context line.'
    ]
  },
  {
    name: 'missing',
    quote: 'calvoro semita lodran',
    line: 'Context before calvoro semita lodran and context after.'
  }
]
export const askQuestion = ({ quote }) => `Explain ${quote}`
const model = 'e2e-ask-citation-fixture'

// No internet/provider credentials: accept ONLY the synthetic Ask requests;
// this fixture supplies wording, not a source locator or highlight geometry.
export async function startCitationModel() {
  let count = 0
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions')
        throw new Error('Unexpected fixture route')
      let raw = ''
      for await (const chunk of request) {
        raw += chunk
        if (raw.length > 32_768) throw new Error('Fixture request too large')
      }
      const body = JSON.parse(raw)
      const user = JSON.parse(body.messages.at(-1).content)
      const fixture = askCitationCases.find((item) => askQuestion(item) === user.question)
      if (body.model !== model || !fixture || user.earlier?.length !== 0)
        throw new Error('Unexpected fixture question')
      const source = user.passages.filter(
        (p) => p.text.replace(/\s+/g, ' ').trim() === fixture.line && /^S[1-6]$/.test(p.id)
      )
      if (source.length !== 1) throw new Error('Fixture passage not present exactly once')
      const content = JSON.stringify({
        status: 'answered',
        sentences: [{ text: fixture.quote + '.', quote: fixture.quote, source: source[0].id }]
      })
      count += 1
      response.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
      response.end(JSON.stringify({ model, choices: [{ message: { content } }] }))
    } catch {
      // No request/source contents are printed or retained.
      response.writeHead(400, { Connection: 'close' })
      response.end()
    }
  })
  server.requestTimeout = 10_000
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model,
    calls: () => count,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      })
  }
}

// This runs at the end of the normal built-Electron smoke, on its disposable
// profile. The native renderer, PDF.js, PDFium, SQLite, gateway and sidecar
// are all real. Only the model answer is scripted on loopback.
export async function askCitationSmoke(win, userData, tinyPdf, check) {
  const provider = await startCitationModel()
  const api = async (method, route, body) => {
    const result = await win.evaluate((request) => window.jarvis.api(request), {
      method,
      path: route,
      ...(body === undefined ? {} : { body })
    })
    if (result.status !== 200)
      throw new Error(`Synthetic Ask setup: ${route} HTTP ${result.status}`)
    return result.body
  }
  try {
    await api('PUT', '/study-ai', { mode: 'off', offline: true })
    const saved = await api('GET', '/settings/local-model')
    const settings = {
      endpoint: provider.endpoint,
      model: provider.model,
      study_enabled: false
    }
    const staged = await api('PUT', '/settings/local-model', {
      ...settings,
      revision: saved.revision
    })
    await api('PUT', '/settings/local-model', {
      ...settings,
      revision: staged.revision,
      study_enabled: true
    })
    const policy = await api('PUT', '/study-ai', { mode: 'local', offline: false })
    check(
      'native Ask uses the real local-only model route',
      policy.mode === 'local' && !policy.online_ready
    )
    const fixtures = []
    for (const fixture of askCitationCases) {
      const title = `e2e-ask-citation-${fixture.name}`
      const file = path.join(userData, title + '.pdf')
      writeFileSync(
        file,
        tinyPdf(['Other page without the citation.'], fixture.lines ?? [fixture.line])
      )
      const doc = await api('POST', '/library/documents', { path: file })
      check(
        `native Ask imported the ${fixture.name} two-page PDF through the real sidecar`,
        doc.page_count === 2 && !doc.scanned
      )
      fixtures.push({ ...fixture, title, file })
    }
    await win
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Study', exact: true })
      .click()

    const ask = async (fixture) => {
      if (await win.getByRole('button', { name: 'Back to your answer', exact: true }).count())
        await win.getByRole('button', { name: 'Back to your answer', exact: true }).click()
      else if (await win.getByRole('button', { name: 'Ask your books', exact: true }).count())
        await win.getByRole('button', { name: 'Ask your books', exact: true }).click()
      if (await win.getByRole('button', { name: 'New question', exact: true }).count())
        await win.getByRole('button', { name: 'New question', exact: true }).click()
      const question = askQuestion(fixture)
      await win.getByLabel('Your question', { exact: true }).fill(question)
      await win.getByRole('button', { name: 'Ask', exact: true }).click()
      const answer = win.getByRole('article', { name: question, exact: true })
      const citation = answer.getByRole('button', {
        name: `Open ${fixture.title}, page 2, paragraph 1`,
        exact: true
      })
      await citation.waitFor({ timeout: 30_000 })
      check(
        `native Ask has an accepted scripted sentence for ${fixture.name}`,
        (await answer.getByText(/Written by AI/).count()) === 1 &&
          (await answer.locator('mark').textContent()) === fixture.quote
      )
      return citation
    }
    const verified = win.getByRole('region', { name: 'Verified selected source' })
    const pageNumber = win.getByRole('spinbutton', { name: 'Page number', exact: true })
    const pageTwo = async () => {
      await pageNumber.waitFor()
      return (await pageNumber.inputValue()) === '2'
    }

    const [unique, duplicate, disjoint, missing] = fixtures
    await (await ask(unique)).click()
    await verified.getByText('Unique on-page text-layer match.', { exact: true }).waitFor()
    const geometry = await win.evaluate(({ line, quote }) => {
      const stage = document.querySelector('[data-testid="page-stage"]')
      const layer = stage?.querySelector('.textLayer')
      if (!stage || !layer) return { ok: false }
      // Independent fixture oracle. Use native ranges on the actual PDF.js text,
      // selecting only the known interior words, not the whole paragraph.
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      const hits = []
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node.textContent === line) hits.push(node)
      if (hits.length !== 1 || line.indexOf(quote) <= 0 || !line.endsWith('after.'))
        return { ok: false, reason: 'expected one fixture text node with surrounding words' }
      const node = hits[0]
      const full = document.createRange()
      full.selectNodeContents(node)
      const expected = document.createRange()
      expected.setStart(node, line.indexOf(quote))
      expected.setEnd(node, line.indexOf(quote) + quote.length)
      const bounds = Array.from(expected.getClientRects())
      const actual = Array.from(
        stage.querySelectorAll('[data-testid="citation-highlight-rect"]'),
        (element) => element.getBoundingClientRect()
      )
      const page = stage.getBoundingClientRect()
      const fullBounds = full.getBoundingClientRect()
      const near = (a, b) => Math.abs(a - b) <= 1
      const inside = (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left >= page.left - 1 &&
        rect.right <= page.right + 1 &&
        rect.top >= page.top - 1 &&
        rect.bottom <= page.bottom + 1
      return {
        ok:
          expected.toString() === quote &&
          bounds.length === 1 &&
          actual.length === bounds.length &&
          bounds.every(inside) &&
          actual.every(
            (rect, i) =>
              inside(rect) &&
              ['left', 'top', 'width', 'height'].every((key) => near(rect[key], bounds[i][key])) &&
              rect.left > fullBounds.left + 1 &&
              rect.right < fullBounds.right - 1
          ),
        count: actual.length,
        exact: bounds.length === 1,
        actualWidth: actual[0]?.width,
        lineWidth: fullBounds.width
      }
    }, unique)
    check(
      'native Ask sentence citation opens page 2 and highlights only the exact interior words',
      (await pageTwo()) && geometry.ok,
      JSON.stringify(geometry)
    )
    await win.getByRole('button', { name: 'Back to library' }).click()

    await (await ask(duplicate)).click()
    await verified
      .getByText('Exact line could not be located on this page. No text was highlighted.', {
        exact: true
      })
      .waitFor()
    const repeated = await win.evaluate((quote) => {
      const layer = document.querySelector('[data-testid="page-stage"] .textLayer')
      return layer ? layer.textContent.split(quote).length - 1 : 0
    }, duplicate.quote)
    check(
      'native Ask opens the verified page but refuses an ambiguous duplicate quote',
      (await pageTwo()) &&
        repeated === 2 &&
        (await win.getByTestId('citation-highlight-rect').count()) === 0
    )
    await win.getByRole('button', { name: 'Back to library' }).click()

    await (await ask(disjoint)).click()
    await verified
      .getByText('Exact line could not be located on this page. No text was highlighted.', {
        exact: true
      })
      .waitFor()
    // The index has one contiguous passage; rendered lines are far apart. A
    // highlight on only the matching substring would incorrectly ignore its context.
    const separated = await win.evaluate((lines) => {
      const layer = document.querySelector('[data-testid="page-stage"] .textLayer')
      if (!layer) return false
      const spans = Array.from(layer.querySelectorAll('span'))
      const matches = lines
        .filter(Boolean)
        .map((line) => spans.filter((s) => s.textContent === line))
      if (matches.some((group) => group.length !== 1)) return false
      const [first, last] = matches.map((group) => group[0].getBoundingClientRect())
      return (
        first.height > 0 &&
        last.height > 0 &&
        last.top - first.top > 3 * Math.max(first.height, last.height)
      )
    }, disjoint.lines)
    check(
      'native Ask refuses an unverifiable visual anchor despite existing exact indexed words',
      (await pageTwo()) &&
        separated &&
        (await win.getByTestId('citation-highlight-rect').count()) === 0
    )
    await win.getByRole('button', { name: 'Back to library' }).click()

    const citation = await ask(missing)
    // The answer referred to the original, but the source line is now absent.
    // Replacing these synthetic bytes exercises the real source-recheck route.
    writeFileSync(
      missing.file,
      tinyPdf(['Other page without the citation.'], ['Replacement page.'])
    )
    await citation.click()
    await win.getByText(/selected passage is unavailable or changed/i).waitFor()
    check(
      'native Ask refuses a missing citation in a changed PDF, without a guessed overlay',
      (await verified.count()) === 0 &&
        (await win.getByTestId('citation-highlight-rect').count()) === 0 &&
        (await win.locator('[data-testid="page-stage"] .textLayer').textContent()) === '' &&
        (await pageNumber.inputValue()) !== '2'
    )
    await win.getByRole('button', { name: 'Back to library' }).click()
    check(
      'native Ask used the scripted loopback provider exactly four times',
      provider.calls() === fixtures.length
    )
  } finally {
    // No live provider remains enabled in the disposable profile after the fixture.
    try {
      await api('PUT', '/study-ai', { mode: 'off', offline: true })
    } finally {
      await provider.close()
    }
  }
}
