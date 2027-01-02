// Lane 3 bug-hunt screen proof: fake YouTube + fake study sites, fresh profile.
// Fixtures only — live YouTube is NOT exercised here. Build first, run under Xvfb.
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const shots = process.argv[2] || '/tmp/lane3-shots'
mkdirSync(shots, { recursive: true })
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-lane3-'))
const checks = []
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [root, `--user-data-dir=${userData}`, '--no-sandbox'],
  cwd: root
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  const nav = win.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Focus Browser' }).click()
  await win.waitForTimeout(800)
  await win.screenshot({ path: `${shots}/01-focus-empty.png` })

  // ---- fake YouTube in the player partition ----
  await app.evaluate(({ session }) => {
    const wav = Buffer.alloc(8044, 128)
    wav.write('RIFF')
    wav.writeUInt32LE(8036, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(8000, 24)
    wav.writeUInt32LE(8000, 28)
    wav.writeUInt16LE(1, 32)
    wav.writeUInt16LE(8, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(8000, 40)
    // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
    const item = (id, title, channel, dur) =>
      `<ytd-video-renderer><a id="video-title" href="/watch?v=${id}" title="${title}">${title}</a>` +
      `<span id="channel-name"><a>${channel}</a></span>` +
      `<ytd-thumbnail-overlay-time-status-renderer>${dur}</ytd-thumbnail-overlay-time-status-renderer></ytd-video-renderer>`
    session.fromPartition('focus-player').protocol.handle('https', (req) => {
      const url = new URL(req.url)
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v')
        return new Response(
          `<title>Lecture ${id}</title><script>{"videoDetails":{"videoId":"${id}","title":"UPSC Lecture","lengthSeconds":"2400"}}</script>` +
            `<h1 style="font-family:sans-serif">Fake lecture player ${id}</h1>` +
            `<video controls loop autoplay muted src="data:audio/wav;base64,${wav.toString('base64')}"></video>`,
          { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      }
      const q = url.searchParams.get('search_query') || ''
      const topic = q.split(' ')[0].toLowerCase()
      const tag = ([...q].reduce((a, c) => a + c.charCodeAt(0), 0) % 90) + 10
      const html =
        item(
          `study0000${tag}`,
          `Indian Polity UPSC lecture — ${topic} basics`,
          'StudyIQ IAS',
          '42:10'
        ) +
        item(`junk00000${tag}`, 'UPSC topper comedy roast prank viral', 'FunChannel', '10:00') +
        item(`short0000${tag}`, 'UPSC Polity revision in 60 seconds', 'QuickIAS', '0:58') +
        item(
          `study1000${tag}`,
          `Modern History UPSC lecture — freedom struggle ${topic}`,
          'Drishti IAS',
          '1:02:03'
        ) +
        item(`junk10000${tag}`, 'Bollywood movie trailer song dance', 'Filmy', '3:20') +
        item(
          `study2000${tag}`,
          `Indian Economy UPSC lecture — inflation and budget ${topic}`,
          'Unacademy UPSC',
          '35:45'
        ) +
        item(
          `study3000${tag}`,
          'UPSC motivation topper strategy and discipline',
          'TopperTalk',
          '18:20'
        ) +
        item(`offtp0000${tag}`, 'Best gaming gameplay challenge', 'Gamer', '12:00')
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    })
    // ---- fake study sites in the focus-browser partition ----
    const pdf =
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
      '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
      '4 0 obj<</Length 58>>stream\nBT /F1 24 Tf 72 720 Td (NCERT Polity Fixture PDF) Tj ET\nendstream endobj\n' +
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n' +
      'trailer<</Root 1 0 R>>\n%%EOF'
    session.fromPartition('focus-browser').protocol.handle('https', (req) => {
      const url = new URL(req.url)
      // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
      const html = (body) =>
        new Response(
          `<title>${url.hostname}</title><body style="font-family:sans-serif">${body}</body>`,
          {
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          }
        )
      if (url.pathname === '/notes.pdf')
        return new Response(pdf, {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="notes.pdf"'
          }
        })
      if (url.pathname === '/syllabus.txt')
        return new Response('UPSC syllabus fixture\n', {
          headers: {
            'Content-Type': 'text/plain',
            'Content-Disposition': 'attachment; filename="syllabus.txt"'
          }
        })
      if (url.hostname === 'other.example')
        return html('<h1>Other site page</h1><p>Cross-origin target.</p>')
      if (url.pathname === '/chapter')
        return html('<h1>Chapter page</h1><p>Same-site navigation.</p>')
      return html(
        '<h1>Study fixture home</h1>' +
          '<p><a id="same" href="/chapter">Same-site chapter</a></p>' +
          '<p><a id="cross" href="https://other.example/page">Cross-site link</a></p>' +
          '<p><a id="blank" href="https://other.example/blank" target="_blank">New-window link</a></p>' +
          '<p><a id="pdf" href="/notes.pdf">NCERT notes PDF</a></p>' +
          '<p><a id="txt" href="/syllabus.txt" download>Download syllabus</a></p>'
      )
    })
  })

  // ---- YouTube tab: no-key feed ----
  await win.getByRole('button', { name: 'YouTube', exact: true }).click()
  const feedStart = Date.now()
  await win
    .waitForFunction(
      () => document.querySelectorAll('section[aria-label] ul li button img').length > 0,
      null,
      { timeout: 60000 }
    )
    .catch(() => {})
  const feedMs = Date.now() - feedStart
  const cards = await win.evaluate(() =>
    [...document.querySelectorAll('ul li button')].map((b) => b.textContent.trim().slice(0, 90))
  )
  check('no-key feed filled', cards.length >= 4, `${cards.length} cards in ${feedMs}ms`)
  check('junk filtered', !cards.some((c) => /comedy|Bollywood|gaming/i.test(c)), cards.join(' | '))
  check('shorts-length filtered', !cards.some((c) => /60 seconds/.test(c)))
  await win.screenshot({ path: `${shots}/02-youtube-feed.png` })
  await win.waitForTimeout(1500)
  const brokenThumbs = await win.evaluate(
    () =>
      [...document.querySelectorAll('ul li button img')].filter(
        (i) => i.complete && !i.naturalWidth
      ).length
  )
  check('no broken thumbnail icons left showing', brokenThumbs === 0, `${brokenThumbs} broken`)

  // click first card -> player opens
  const firstCard = win.locator('ul li button').first()
  await firstCard.scrollIntoViewIfNeeded().catch(() => {})
  await firstCard.click()
  await win.waitForTimeout(2500)
  const now = await win.evaluate(async () => {
    try {
      return await window.jarvis.ext.player.nowPlaying()
    } catch (e) {
      return { error: String(e) }
    }
  })
  check('video click opens player', now && now.videoId, JSON.stringify(now))
  const statusText = await win.evaluate(() =>
    [...document.querySelectorAll('[role=status]')].map((e) => e.textContent).join(' | ')
  )
  check('no ERR_FAILED / did-not-open message', !/ERR_|did not open/i.test(statusText), statusText)
  const paneBox = await win.evaluate(() => {
    const r = document.querySelector('[data-testid=player-pane]')?.getBoundingClientRect()
    return r ? { top: r.top, bottom: r.bottom, inner: innerHeight } : null
  })
  // Playwright screenshots capture the renderer only, never the native guest
  // view above it, so the view's own bounds/visibility are the proof here.
  const guest = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.map((v) => ({
      url: v.webContents.getURL(),
      bounds: v.getBounds(),
      visible: v.getVisible()
    }))
  )
  check(
    'native player view visible on the watch page',
    guest.some((v) => v.visible && v.url.includes('/watch?v=') && v.bounds.width > 300),
    JSON.stringify(guest)
  )
  check(
    'player pane scrolled into view',
    paneBox && paneBox.top < paneBox.inner && paneBox.bottom > 0,
    JSON.stringify(paneBox)
  )
  await win.screenshot({ path: `${shots}/03-youtube-playing.png` })

  // topic chip
  await win
    .getByRole('button', { name: 'Geography', exact: true })
    .click()
    .catch(() => {})
  await win.waitForTimeout(3000)
  const topicCards = await win.evaluate(
    () => document.querySelectorAll('section[aria-label="JARVIS feed"] ul li button').length
  )
  check('topic chip refills grid', topicCards > 0, `${topicCards} cards`)
  await win.screenshot({ path: `${shots}/04-youtube-topic.png` })

  // search box results
  const search = win.getByRole('searchbox')
  await search.fill('polity')
  await search.press('Enter')
  await win.waitForTimeout(2500)
  const searchText = await win.evaluate(() => document.body.innerText.slice(0, 4000))
  check('search shows results', /Indian Polity UPSC lecture/.test(searchText))
  const order = await win.evaluate(() => {
    const results = document.querySelector('ul[aria-label="Search player"]')
    const feed = document.querySelector('section[aria-label="JARVIS feed"]')
    return results && feed
      ? results.getBoundingClientRect().top + scrollY < feed.getBoundingClientRect().top + scrollY
      : false
  })
  check('search results sit above the feed', order)
  await win.screenshot({ path: `${shots}/05-youtube-search.png` })

  // ---- Study Web: tabs / redirect / downloads / PDF ----
  await win
    .getByRole('button', { name: 'Study web', exact: true })
    .first()
    .click()
    .catch(async () => {
      await nav.getByRole('link', { name: 'Focus Browser' }).click()
    })
  await win.waitForTimeout(600)
  const input = win.getByRole('textbox', { name: 'Study URL' })
  await input.fill('https://study.example/')
  await input.press('Enter')
  await win
    .getByText('Page opened')
    .waitFor({ timeout: 15000 })
    .catch(() => {})
  await win.waitForTimeout(1000)
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const guestClick = (id) =>
    app.evaluate(async ({ BrowserWindow }, elId) => {
      const views = BrowserWindow.getAllWindows()[0].contentView.children
      for (const v of views) {
        try {
          const hit = await v.webContents.executeJavaScript(
            `(()=>{const a=document.getElementById(${JSON.stringify(elId)});if(a){a.click();return location.href}return ''})()`
          )
          if (hit) return hit
        } catch {
          // Not the guest holding this link; try the next view.
        }
      }
      return ''
    }, id)
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- native JS smoke
  const tabLabels = () =>
    win.evaluate(() =>
      [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim())
    )
  check('study page opened in tab', (await tabLabels()).length === 1, (await tabLabels()).join(','))
  const pageBox = await win.evaluate(() => {
    const r = document.querySelector('[data-testid=page-pane]')?.getBoundingClientRect()
    return r ? { top: r.top, inner: innerHeight } : null
  })
  check(
    'page pane scrolled into view',
    pageBox && pageBox.top < pageBox.inner,
    JSON.stringify(pageBox)
  )
  await win.screenshot({ path: `${shots}/06-browser-open.png` })

  // cross-origin link -> new tab, original kept
  await guestClick('cross')
  await win.waitForTimeout(1800)
  let tabs = await tabLabels()
  check('cross-site link opens new tab', tabs.length === 2, tabs.join(' | '))
  await win.screenshot({ path: `${shots}/07-browser-cross-tab.png` })

  // switch back to first tab, target=_blank -> another tab
  await win.locator('[role=tab]').first().click()
  await win.waitForTimeout(800)
  await guestClick('blank')
  await win.waitForTimeout(1800)
  tabs = await tabLabels()
  check('target=_blank opens new tab', tabs.length === 3, tabs.join(' | '))

  // + New tab button, then close it
  await win.getByRole('button', { name: /New tab/ }).click()
  await win.waitForTimeout(800)
  tabs = await tabLabels()
  check('new tab button', tabs.length === 4, tabs.join(' | '))
  const urlValue = await input.inputValue()
  check('new tab clears address box', urlValue === '', JSON.stringify(urlValue))
  await win.screenshot({ path: `${shots}/08-browser-tabs.png` })
  const closeBtns = win.getByRole('button', { name: /Close tab/ })
  await closeBtns.last().click()
  await win.waitForTimeout(800)
  tabs = await tabLabels()
  check('close tab', tabs.length === 3, tabs.join(' | '))

  // back to first tab: PDF link -> download listed + PDF viewer tab
  await win.locator('[role=tab]').first().click()
  await win.waitForTimeout(800)
  await guestClick('pdf')
  await win.waitForTimeout(3000)
  tabs = await tabLabels()
  const body1 = await win.evaluate(() => document.body.innerText)
  check(
    'PDF opens viewer tab',
    tabs.some((t) => /PDF/.test(t)),
    tabs.join(' | ')
  )
  check(
    'PDF download listed completed',
    /notes\.pdf/.test(body1) && /Completed|Downloaded|Saved/i.test(body1),
    body1.match(/notes\.pdf[^\n]*/)?.[0] || 'not listed'
  )
  await win.screenshot({ path: `${shots}/09-browser-pdf.png` })

  // txt download from first tab
  await win.locator('[role=tab]').first().click()
  await win.waitForTimeout(800)
  await guestClick('txt')
  await win.waitForTimeout(2500)
  const body2 = await win.evaluate(() => document.body.innerText)
  check(
    'txt download saved + listed',
    /syllabus\.txt/.test(body2),
    body2.match(/syllabus\.txt[^\n]*/)?.[0] || 'not listed'
  )
  await win.screenshot({ path: `${shots}/10-browser-downloads.png` })

  // same-site link stays in tab
  const before = (await tabLabels()).length
  await guestClick('same')
  await win.waitForTimeout(1500)
  tabs = await tabLabels()
  check('same-site link stays in tab', tabs.length === before, tabs.join(' | '))
  await win.screenshot({ path: `${shots}/11-browser-samesite.png` })

  console.log('USERDATA', userData)
  console.log('SUMMARY', JSON.stringify(checks))
} finally {
  await app.close().catch(() => {})
}
