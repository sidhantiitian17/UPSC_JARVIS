/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations possible */
// Launches the BUILT app (run `pnpm build` first) and checks the shell + security basics.
// Linux CI/cloud: xvfb-run -a pnpm e2e      Windows/macOS: pnpm e2e
import { _electron as electron } from 'playwright-core'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { execSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { citationHighlightSmoke } from './citation-highlight-smoke.mjs'
import { askCitationSmoke } from './ask-citation-smoke.mjs'
import { caEditionSmoke, prepareCaEditionFixture } from './ca-edition-smoke.mjs'
import { mainsValueBankSmoke } from './mains-value-bank-smoke.mjs'
import { mainsSourceQuestionSmoke } from './mains-source-question-smoke.mjs'
import { backwardPlannerSmoke } from './backward-planner-smoke.mjs'
import { mainsFullPaperSmoke } from './mains-full-paper-smoke.mjs'
import { mainsNonGsSmoke } from './mains-non-gs-smoke.mjs'
import { mainsEssaySmoke } from './mains-essay-smoke.mjs'
import { modsLocaleSmoke } from './mods-locale-smoke.mjs'
import { upscNoticeSmoke } from './upsc-notice-smoke.mjs'
import { adaptiveInterviewSmoke } from './adaptive-interview-smoke.mjs'
import { phoneRevisionTsvSmoke } from './phone-revision-tsv-smoke.mjs'
import { scannedReaderSmoke } from './scanned-reader-smoke.mjs'
import { pyqLabSmoke } from './pyq-lab-smoke.mjs'
import { mainsArchiveSmoke } from './mains-archive-smoke.mjs'
import { mainsArchiveAssociationSmoke } from './mains-archive-association-smoke.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(import.meta.url)('electron')
const SCREENS = [
  'today',
  'study',
  'syllabus',
  'pyq',
  'mains',
  'ca',
  'interview',
  'browser',
  'insights',
  'mods',
  'agent',
  'settings'
]

// Throwaway profile so every run starts with an empty database and never touches the owner's data.
const userData = mkdtempSync(path.join(tmpdir(), 'jarvis-e2e-'))
const syntheticSyllabus = prepareCaEditionFixture(root, userData)

/** Minimal text PDF (no dependencies) so the real library pipeline can be exercised. */
function tinyPdf(lines, secondPage = []) {
  const body = `BT /F1 12 Tf 14 TL 50 740 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    secondPage.length
      ? '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>'
      : '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  if (secondPage.length) {
    const body2 = `BT /F1 12 Tf 14 TL 50 740 Td ${secondPage.map((l) => `(${l}) Tj T*`).join(' ')} ET`
    objs.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 7 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${body2.length} >>\nstream\n${body2}\nendstream`
    )
  }
  let out = '%PDF-1.4\n'
  const offs = []
  objs.forEach((o, i) => {
    offs.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const x = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return out
}

// Another copy of the app may run on this computer; only processes started after this one count as left.
const sidecars = () => {
  try {
    // '[j]arvis' keeps pgrep from matching its own shell command line.
    const sidecarProject = path.resolve(root, '..', 'sidecar')
    return (
      execSync("pgrep -f '[j]arvis --port' || true")
        .toString()
        .trim()
        .split('\n')
        .filter(Boolean)
        // Only this checkout's sidecar counts: other checkouts/apps on the same
        // machine run their own `jarvis --port` processes. Where /proc is absent
        // (macOS) the cmdline cannot be read, so keep the pid as before.
        .filter((pid) => {
          try {
            return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(sidecarProject)
          } catch {
            return !existsSync('/proc')
          }
        })
    )
  } catch {
    return []
  }
}
const sidecarsBefore = process.platform === 'win32' ? [] : sidecars()

const app = await electron.launch({
  executablePath: electronPath,
  args: [
    root,
    `--user-data-dir=${userData}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  cwd: root,
  env: { ...process.env, JARVIS_SYLLABUS_DIR: syntheticSyllabus }
})
let failed = false
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failed = true
}
try {
  const win = await app.firstWindow()
  await win.waitForSelector('nav[aria-label="Main"]', { timeout: 20000 })
  check('window title', (await win.title()) === 'UPSC JARVIS')
  const hrefs = await win.$$eval('nav[aria-label="Main"] a', (as) =>
    as.map((a) => a.getAttribute('href'))
  )
  check(
    'twelve sidebar links',
    JSON.stringify(hrefs) === JSON.stringify(SCREENS.map((s) => `#/${s}`))
  )
  // Compact navigation controls use the real native window; keep this
  // in the full owned-app smoke to exercise its proven shutdown path.
  const nativeNav = win.getByRole('navigation', { name: 'Main' })
  const todayLink = nativeNav.getByRole('link', { name: 'Today', exact: true })
  const caLink = nativeNav.getByRole('link', { name: 'Current Affairs' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await win.waitForFunction(() => innerWidth <= 1200)
  const bounds = await nativeNav.evaluate((el) =>
    Array.from(el.querySelectorAll('a'), (link) => {
      const b = link.getBoundingClientRect()
      const icon = link.querySelector('svg').getBoundingClientRect()
      return { w: b.width, h: b.height, iw: icon.width, ih: icon.height }
    })
  )
  check(
    'compact rail retains twelve >=44px hit areas and 18px icons',
    bounds.length === 12 &&
      bounds.every(({ w, h, iw, ih }) => w >= 44 && h >= 44 && iw === 18 && ih === 18)
  )
  const compactLabel = caLink.locator('.shell-nav-label')
  await win.mouse.move(500, 50)
  await caLink.hover()
  const shows = await compactLabel.isVisible()
  await compactLabel.hover()
  const stays = await compactLabel.isVisible()
  await win.keyboard.press('Escape')
  const dismiss = !(await compactLabel.isVisible())
  await win.mouse.move(500, 50)
  await caLink.hover()
  check(
    'compact hover label remains hoverable, dismissible and re-enters',
    shows && stays && dismiss && (await compactLabel.isVisible())
  )
  await win.mouse.move(500, 50)
  await todayLink.focus()
  const focusedLabel = await todayLink.locator('.shell-nav-label').isVisible()
  await win.keyboard.press('Escape')
  check(
    'compact keyboard focus shows dismissible route name and current page',
    focusedLabel &&
      !(await todayLink.locator('.shell-nav-label').isVisible()) &&
      (await todayLink.getAttribute('aria-current')) === 'page'
  )
  const skipLink = win.getByRole('link', { name: 'Skip to content' })
  await skipLink.focus()
  const beforeSkip = await win.evaluate(() => location.hash)
  await win.keyboard.press('Enter')
  check(
    'skip-to-content focuses main without route change',
    (await win.getByRole('main').evaluate((el) => el === document.activeElement)) &&
      (await win.evaluate(() => location.hash)) === beforeSkip
  )
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 850))
  await win.waitForFunction(() => innerWidth > 1200)
  await caLink.focus()
  await win.keyboard.press('Escape')
  check('wide rail retains visible label after Escape', await compactLabel.isVisible())
  await nativeNav.getByRole('link', { name: 'Syllabus', exact: true }).click()
  await win.getByRole('heading', { name: 'Syllabus', exact: true, level: 1 }).waitFor()
  check('navigation works', (await win.textContent('h1')) === 'Syllabus')
  const treeOk = await win
    // The renderer retries sidecar-not-ready for 30s at startup (api/client.ts
    // startupRetry), so wait past that window before calling the tree broken.
    .waitForSelector('[role="tree"] >> text=GS Paper I', { timeout: 40000 })
    .then(() => true)
    .catch(() => false)
  check('syllabus tree loads from the real sidecar', treeOk)
  const leak = await win.evaluate(() => ({ req: typeof require, proc: typeof process }))
  check(
    'renderer has no node globals',
    leak.req === 'undefined' && leak.proc === 'undefined',
    JSON.stringify(leak)
  )
  // Real sidecar: engine becomes ready, /health works through the bridge, unsafe paths are refused.
  let ready = false
  for (let i = 0; i < 120 && !ready; i++) {
    ready = (await win.evaluate(() => window.jarvis.status())).ready
    if (!ready) await new Promise((r) => setTimeout(r, 500))
  }
  check('sidecar ready', ready)
  const health = await win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/health' }))
  check(
    'GET /health through bridge',
    health.status === 200 && health.body.status === 'ok',
    JSON.stringify(health)
  )
  const refused = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/../etc/passwd' }).then(
      () => false,
      () => true
    )
  )
  check('unsafe api path refused', refused)

  // Real library pipeline through the bridge: add a PDF, see it listed, find it by search.
  const pdfPath = path.join(userData, 'e2e-polity.pdf')
  const shortSentences = [
    'In this fictional archive, equality is described in Section 14 for trainees.',
    'The imaginary assembly contains 52 members in this invented example.',
    'A fictional council has 24 chairs in the imaginary meeting room.',
    'This invented policy gives 35 days for an imaginary application.',
    'In a made-up table, the sample has 46 rows of fictional entries.',
    'The invented finance panel has 58 tokens available for practice.',
    'The fictional review occurs every 67 minutes in this exercise.'
  ]
  writeFileSync(
    pdfPath,
    tinyPdf(shortSentences, ['The second fictional page is an isolated navigation marker.'])
  )
  const vaultDir = path.join(userData, 'vault')
  mkdirSync(vaultDir)
  const vaultSet = await win.evaluate(
    (v) => window.jarvis.api({ method: 'PUT', path: '/settings', body: { vault_path: v } }),
    vaultDir
  )
  check('vault folder accepted', vaultSet.status === 200)
  const added = await win.evaluate(
    (p) => window.jarvis.api({ method: 'POST', path: '/library/documents', body: { path: p } }),
    pdfPath
  )
  check(
    'PDF added to library',
    added.status === 200 && added.body.page_count === 2,
    JSON.stringify(added.body)
  )
  const found = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/library/search?q=equality' })
  )
  check('library search finds the text', found.status === 200 && found.body.length > 0)
  await win.click('text=Study')
  const listed = await win
    .waitForSelector('ul[aria-label="Documents"] >> text=e2e-polity', { timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  check('Study screen lists the document', listed)
  await win.click('button[aria-label="Open e2e-polity"]')
  const textOk = await win
    .waitForFunction(
      () => document.querySelector('.textLayer')?.textContent?.includes('equality'),
      null,
      {
        timeout: 30000
      }
    )
    .then(() => true)
    .catch(() => false)
  check('reader renders the page with a text layer (pdf.js + worker)', textOk)
  const painted = await win.evaluate(() => {
    const c = document.querySelector('canvas')
    if (!c || c.width === 0) return false
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true
    return false
  })
  check('reader canvas has painted pixels', painted)
  const viewer = win.getByRole('region', { name: 'PDF page viewer' })
  const pageState = () => win.getByRole('spinbutton', { name: 'Page number' }).inputValue()
  const savedPosition = () =>
    win.evaluate(
      (id) => window.jarvis.api({ method: 'GET', path: `/library/documents/${id}` }),
      added.body.id
    )
  const beforePosition = await savedPosition()
  await todayLink.focus()
  await win.keyboard.press('ArrowRight')
  await win.waitForTimeout(400)
  const outsidePosition = await savedPosition()
  check(
    'reader outside navigation arrow does not turn or persist a page',
    beforePosition.status === 200 &&
      outsidePosition.status === 200 &&
      beforePosition.body.last_page === 1 &&
      outsidePosition.body.last_page === 1 &&
      (await pageState()) === '1'
  )
  const zoomIn = win.getByRole('button', { name: 'Zoom in' })
  // Real horizontal overflow: local ArrowRight scrolls rather than turning the page.
  for (let i = 0; i < 8 && (await zoomIn.isEnabled()); i++) {
    await zoomIn.click()
    await win.waitForTimeout(100)
  }
  await win.waitForFunction(() => {
    const el = document.querySelector('[aria-label="PDF page viewer"]')
    return el && el.scrollWidth - el.clientWidth > 50
  })
  await viewer.evaluate((el) => {
    el.scrollLeft = 0
  })
  await viewer.focus()
  await win.keyboard.press('ArrowRight')
  await win.waitForFunction(
    () => document.querySelector('[aria-label="PDF page viewer"]').scrollLeft > 0
  )
  check(
    'reader local arrow preserves native horizontal scroll before edge',
    (await pageState()) === '1'
  )
  await win.getByRole('button', { name: 'Fit width' }).click()
  await win.waitForFunction(() => {
    const el = document.querySelector('[aria-label="PDF page viewer"]')
    return el && el.scrollWidth - el.clientWidth <= 1
  })
  await viewer.focus()
  await win.keyboard.press('ArrowRight')
  await win.waitForFunction(() =>
    document.querySelector('.textLayer')?.textContent?.includes('isolated navigation marker')
  )
  await win.waitForFunction(async (id) => {
    const res = await window.jarvis.api({ method: 'GET', path: `/library/documents/${id}` })
    return res.status === 200 && res.body.last_page === 2
  }, added.body.id)
  check('reader focused fit-width edge turns and saves page 2', (await pageState()) === '2')
  await win.keyboard.press('ArrowLeft')
  await win.waitForFunction(() =>
    document.querySelector('.textLayer')?.textContent?.includes('equality')
  )
  await win.waitForFunction(async (id) => {
    const res = await window.jarvis.api({ method: 'GET', path: `/library/documents/${id}` })
    return res.status === 200 && res.body.last_page === 1
  }, added.body.id)
  await win.click('button[aria-label="Set start bookmark at paragraph 1"]')
  await win.waitForSelector('[role="status"] >> text=Reading since page 1')
  const timerShown = await win
    .waitForSelector('[role="timer"] >> text=Focus', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('focus timer starts with the start bookmark', timerShown)
  const runningTimer = win.getByRole('timer')
  const timerStatus = await runningTimer.getAttribute('aria-label')
  await todayLink.focus()
  await win.keyboard.press('Space')
  await viewer.focus()
  await win.keyboard.press('Shift+Space')
  await win.waitForTimeout(100)
  check(
    'outside and modified Space leave the only running timer unchanged',
    (await runningTimer.count()) === 1 &&
      (await runningTimer.getAttribute('aria-label')) === timerStatus &&
      (await win.getByRole('button', { name: 'Pause timer' }).isVisible())
  )

  // The focus timer must remain visible and directly operable at the supported
  // 1100×700 window. This resizes the live study session; no new timer is started.
  const originalSize = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getSize()
  )
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await win.waitForFunction(() => innerWidth < 1200)
  const compactTimer = await win.evaluate(() => {
    const timer = document.querySelector('[role="timer"]')
    const clock = timer?.querySelector('.timer-clock')
    const button = timer?.querySelector('button')
    const rail = document.querySelector('.shell-nav-rail')
    if (!timer || !clock || !button || !rail) return null
    const box = timer.getBoundingClientRect()
    const railBox = rail.getBoundingClientRect()
    const target = button.getBoundingClientRect()
    // Probe the maximum configured 180-minute clock in the exact rendered font,
    // without changing live TimerContext state or injecting a fake timer.
    const maxClock = clock.cloneNode(true)
    maxClock.textContent = '180:00'
    maxClock.style.position = 'absolute'
    maxClock.style.width = 'max-content'
    maxClock.style.visibility = 'hidden'
    timer.append(maxClock)
    const longest = maxClock.getBoundingClientRect().width
    maxClock.remove()
    return {
      visible: box.width > 0 && box.height > 0,
      inRail: box.left >= railBox.left && box.right <= railBox.right && box.bottom <= innerHeight,
      width: target.width,
      height: target.height,
      clockText: clock.textContent,
      clockWidth: clock.getBoundingClientRect().width,
      longest
    }
  })
  check(
    'compact focus timer remains readable and fits largest supported clock and target',
    compactTimer?.visible &&
      compactTimer.inRail &&
      compactTimer.width >= 44 &&
      compactTimer.height >= 44 &&
      /^\d+:\d{2}$/.test(compactTimer.clockText) &&
      compactTimer.longest <= compactTimer.clockWidth,
    JSON.stringify(compactTimer)
  )
  await win.getByRole('button', { name: 'Pause timer' }).focus()
  await win.keyboard.press('Space')
  await win.getByRole('button', { name: 'Resume timer' }).waitFor()
  const pausedClock = await win.locator('.timer-clock').textContent()
  await win.waitForTimeout(300)
  check(
    'compact keyboard Pause retains clock without ending study',
    (await win.locator('.timer-clock').textContent()) === pausedClock &&
      (await win.getByRole('timer').getAttribute('aria-label')).includes('paused') &&
      (await win.locator('text=Reading since page 1').count()) > 0
  )
  if (process.env.JARVIS_TIMER_SCREENSHOT)
    await win.screenshot({ path: process.env.JARVIS_TIMER_SCREENSHOT })
  await win.getByRole('button', { name: 'Resume timer' }).focus()
  await win.keyboard.press('Enter')
  await win.getByRole('button', { name: 'Pause timer' }).waitFor()
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size),
    originalSize
  )
  await win.waitForFunction(() => innerWidth >= 1200)
  check(
    'wide focus timer remains visible with a single resumed timer',
    (await win.getByRole('timer').count()) === 1 &&
      (await win.getByRole('button', { name: 'Pause timer' }).isVisible())
  )
  const idle = await win.evaluate(() => window.jarvis.idleSeconds())
  check(
    'system idle time is readable from main',
    typeof idle === 'number' && idle >= 0,
    String(idle)
  )
  await win.click('button[aria-label="Set end bookmark at paragraph 1"]')
  const saved = await win
    .waitForSelector('section[aria-label="Session saved"]', { timeout: 30000 })
    .then(() => true)
    .catch(() => false)
  check('start/end bookmarks save a session', saved)
  // The recall gate opens by itself; answer every question by keyboard (offline cloze quiz: no AI keys here).
  const gateOpen = await win
    .waitForSelector('[role="dialog"][aria-label="Recall gate"] >> text=/Question 1 of/', {
      timeout: 30000
    })
    .then(() => true)
    .catch(() => false)
  check('recall gate opens after the end bookmark', gateOpen)
  const total = Number((await win.textContent('text=/Question 1 of/')).match(/of (\d+)/)[1])
  check('short gate has questions from the range', total >= 3 && total < 10, String(total))
  const modal = win.getByRole('dialog', { name: 'Recall gate', exact: true })
  const modalFocus = () => modal.evaluate((el) => el.contains(document.activeElement))
  const initialFocus = await modalFocus()
  const inertProof = await win.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Main"]')
    const route = location.hash
    nav.querySelector('a').focus()
    return {
      inert: Boolean(nav.closest('[inert]')),
      inDialog: Boolean(
        document.activeElement.closest('[role="dialog"][aria-label="Recall gate"]')
      ),
      routeUnchanged: route === location.hash
    }
  })
  const emergency = modal.getByRole('button', { name: 'Emergency skip' })
  await emergency.focus()
  await win.keyboard.press('Tab')
  const wrappedForward = await modal
    .getByRole('radio')
    .first()
    .evaluate((el) => el === document.activeElement)
  await win.keyboard.press('Shift+Tab')
  const wrappedBack = await emergency.evaluate((el) => el === document.activeElement)
  await emergency.click()
  const skipDialog = win.getByRole('alertdialog', { name: 'Confirm emergency skip' })
  await skipDialog.waitFor()
  const skipFocus = await skipDialog.evaluate((el) => el.contains(document.activeElement))
  const keep = skipDialog.getByRole('button', { name: 'Keep going' })
  const skipAnyway = skipDialog.getByRole('button', { name: 'Skip anyway' })
  await keep.focus()
  await win.keyboard.press('Tab')
  const nestedForward = await skipAnyway.evaluate((el) => el === document.activeElement)
  await win.keyboard.press('Shift+Tab')
  const nestedBack = await keep.evaluate((el) => el === document.activeElement)
  // No confirmation action: the ordinary answer shortcuts may not escape this scope.
  await win.keyboard.press('1')
  await win.keyboard.press('g')
  await keep.click()
  await skipDialog.waitFor({ state: 'detached' })
  check(
    'real recall modal contains focus, inert background and nested skip Tab wrapping',
    initialFocus &&
      inertProof.inert &&
      inertProof.inDialog &&
      inertProof.routeUnchanged &&
      wrappedForward &&
      wrappedBack &&
      skipFocus &&
      nestedForward &&
      nestedBack &&
      (await modalFocus())
  )

  const gateReceipt = () =>
    win.evaluate(async () => {
      const pending = await window.jarvis.api({ method: 'GET', path: '/sessions/awaiting-gate' })
      const receipt = await window.jarvis.api({
        method: 'GET',
        path: `/sessions/${pending.body.id}/gate`
      })
      return { pending, receipt }
    })
  const gateBeforeKeys = await gateReceipt()
  await modal.focus()
  await win.keyboard.press('Control+2')
  await modal.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '3',
        bubbles: true,
        repeat: true,
        cancelable: true
      })
    )
  )
  // Temporary test-only editable field exercises the actual React focus/key boundary.
  await modal.evaluate((el) => {
    const input = document.createElement('textarea')
    input.id = 'native-gate-key-probe'
    el.append(input)
    input.focus()
  })
  await win.keyboard.press('2')
  const editableText = await win.locator('#native-gate-key-probe').inputValue()
  const noChoice = (await modal.locator('input[type=radio]:checked').count()) === 0
  await modal.evaluate((el) => {
    el.querySelector('#native-gate-key-probe').remove()
    el.focus()
  })
  // Positive ordinary key should select, not grade until intentional confidence.
  await win.keyboard.press('1')
  await modal.getByRole('group', { name: 'How sure are you?' }).waitFor()
  await win.keyboard.press('Control+g')
  await modal.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'g',
        bubbles: true,
        repeat: true,
        cancelable: true
      })
    )
  )
  await modal.evaluate((el) => {
    const input = document.createElement('textarea')
    input.id = 'native-confidence-key-probe'
    el.append(input)
    input.focus()
  })
  await win.keyboard.press('g')
  const confidenceText = await win.locator('#native-confidence-key-probe').inputValue()
  await modal.evaluate((el) => {
    el.querySelector('#native-confidence-key-probe').remove()
    el.focus()
  })
  const gateAfterKeys = await gateReceipt()
  check(
    'real recall ignores modified repeat and editable keys but accepts ordinary local choice',
    noChoice &&
      editableText === '2' &&
      confidenceText === 'g' &&
      (await modal.getByTestId('verdict').count()) === 0 &&
      (await modal.getByRole('radio').first().isChecked()) &&
      gateBeforeKeys.pending.status === 200 &&
      gateAfterKeys.pending.status === 200 &&
      gateBeforeKeys.receipt.status === 200 &&
      gateAfterKeys.receipt.status === 200 &&
      gateBeforeKeys.pending.body.id === gateAfterKeys.pending.body.id &&
      gateBeforeKeys.receipt.body.answered_question_ids.length === 0 &&
      gateAfterKeys.receipt.body.answered_question_ids.length === 0
  )

  for (let i = 0; i < total; i++) {
    await win.waitForSelector(`text=/Question ${i + 1} of/`)
    await win.keyboard.press('1')
    await win.keyboard.press('g')
    await win.waitForSelector('[data-testid="verdict"]')
    await win.keyboard.press('Enter')
  }
  // Optional practice questions come first when they are ready before the last answer.
  const gateResult = win.locator('section[aria-label="Gate result"]')
  const seeResult = modal.getByRole('button', { name: 'See scored result' })
  await gateResult
    .or(seeResult)
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => undefined)
  if (await seeResult.isVisible()) await seeResult.click()
  const resultShown = await gateResult
    .waitFor({ timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  check('gate result is shown after the last answer', resultShown)
  const noGateWaiting = await win.evaluate(async () => {
    const r = await window.jarvis.api({ method: 'GET', path: '/sessions/awaiting-gate' })
    return r.status === 200 && r.body === null
  })
  check('finished gate no longer awaits', noGateWaiting)
  check(
    'short gate explicitly reports practice only and no new credit',
    (await win.locator('section[aria-label="Gate result"]').innerText()).includes(
      'Practice only'
    ) &&
      (await win.locator('section[aria-label="Gate result"]').innerText()).includes(
        'No new XP, coverage or review cards.'
      )
  )
  await win.click('button:has-text("Done")')
  await modal.waitFor({ state: 'detached' })
  const restoredFocus = await win.evaluate(() => {
    const active = document.activeElement
    return (
      !document.querySelector('nav[aria-label="Main"]').closest('[inert]') &&
      active !== document.body &&
      active !== document.documentElement &&
      !active.closest('[inert]') &&
      (active.id === 'main-content' || Boolean(active.closest('main')))
    )
  })
  check(
    'real recall close restores usable application focus and removes background inert',
    restoredFocus
  )

  check(
    'short practice does not write checked-session vault notes',
    !existsSync(path.join(vaultDir, 'JARVIS', 'Sessions'))
  )
  const stats = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/review/stats' })
  )
  check(
    'short gate creates no FSRS cards',
    stats.status === 200 && stats.body.total_cards === 0,
    JSON.stringify(stats.body)
  )
  await win.click('nav[aria-label="Main"] >> text=Today')
  const todayOk = await win
    .waitForSelector('h1:has-text("Today")', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Today screen renders with review stats', todayOk)
  const levelShown = await win
    .waitForSelector('text=/Level \\d+/', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Today shows the level and streak card', levelShown)
  const warmupReceipts = () =>
    win.evaluate(async () => {
      const get = (path) => window.jarvis.api({ method: 'GET', path })
      const [review, gate, progress] = await Promise.all([
        get('/review/stats'),
        get('/sessions/awaiting-gate'),
        get('/gamification/progress')
      ])
      return {
        status: [review.status, gate.status, progress.status],
        review: review.body,
        gate: gate.body,
        xp: progress.body.xp_total,
        minutes: progress.body.today_minutes
      }
    })
  // A break starts when the recall gate closes; the warm-up needs an idle timer.
  const skipBreak = win.getByRole('button', { name: 'Skip break' })
  const breakStarted = await skipBreak
    .waitFor({ timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('a break starts after the recall gate', breakStarted)
  if (breakStarted) await skipBreak.click()
  const warmupBefore = await warmupReceipts()
  const warmup = win.getByRole('region', { name: 'Two-minute start ritual' })
  await warmup.getByRole('button', { name: 'Start 2-minute warm-up' }).click()
  const warmupTimer = warmup.getByRole('timer', { name: 'Warm-up time remaining' })
  await warmupTimer.waitFor({ state: 'visible' })
  const warmupTime = await warmupTimer.textContent()
  await warmup.getByRole('button', { name: 'Cancel warm-up' }).click()
  await warmupTimer.waitFor({ state: 'detached' })
  const warmupAfter = await warmupReceipts()
  check(
    'real Today warm-up appears and cancels without study receipts',
    /^\d+:\d{2}$/.test(warmupTime) &&
      warmupBefore.status.every((status) => status === 200) &&
      warmupBefore.gate === null &&
      JSON.stringify(warmupBefore) === JSON.stringify(warmupAfter)
  )

  await win.click('button:has-text("Having a rough day?")')
  const badDayOn = await win
    .waitForSelector('text=/Bad-day mode is on for today/', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('bad-day mode switches on from Today', badDayOn)
  await win.click('button:has-text("Back to the normal goal")')
  await win.fill('input[aria-label="Free hours"]', '3')
  await win.click('button:has-text("Make plan")')
  const planShown = await win
    .waitForSelector('ol[aria-label="Today\'s plan"] >> text=/min/', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Plan my day builds an hour-wise plan', planShown)
  await win.click('nav[aria-label="Main"] >> text=Insights')
  const insightsOk = await win
    .waitForSelector('section[aria-label="Claimed versus verified"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Insights shows claimed versus verified', insightsOk)
  const pyqCard = await win
    .waitForSelector('section[aria-label="PYQ weightage versus your time"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Insights shows the PYQ weightage card', pyqCard)
  await win.click('nav[aria-label="Main"] >> text=PYQ Lab')
  await win.waitForSelector('[data-testid="empty-state"]', { timeout: 10000 })
  await win.click('button:has-text("Import PYQs")')
  const pyqListed = await win
    .waitForSelector('li[aria-label="Prelims 2023 gs-paper-1"]', { timeout: 30000 })
    .then(() => true)
    .catch(() => false)
  check('PYQ Lab imports the real Phase 0 dataset and lists its papers', pyqListed)
  const pyqPapers = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/pyq/papers' })
  )
  check(
    'all 22 papers and 1612 questions are in SQLite',
    pyqPapers.status === 200 &&
      pyqPapers.body.length === 22 &&
      pyqPapers.body.reduce((n, p) => n + p.total, 0) === 1612
  )
  await win.getByRole('button', { name: 'Attempt strategy' }).click()
  await win.getByRole('radio', { name: 'Expected value' }).check()
  await win.getByLabel('Correct points', { exact: true }).fill('2')
  await win.getByLabel('Wrong deduction', { exact: true }).fill('2/3')
  await win.getByLabel('Paper total', { exact: true }).fill('100')
  await win.getByLabel('Scenario A attempted', { exact: true }).fill('80')
  await win.getByLabel('Scenario A accuracy assumption (%)', { exact: true }).fill('75')
  await win.getByLabel('Scenario B attempted', { exact: true }).fill('90')
  await win.getByLabel('Scenario B accuracy assumption (%)', { exact: true }).fill('60')
  await win.getByRole('button', { name: 'Compare scenarios' }).click()
  await win.getByText('Expected points under your assumptions', { exact: true }).waitFor()
  check(
    'real hypothetical PYQ strategy uses exact rational arithmetic without prediction',
    (await win
      .getByText('Scenario A: 320/3 points (80/100 attempted)', { exact: true })
      .isVisible()) &&
      (await win
        .getByText('Scenario B: 84 points (90/100 attempted)', { exact: true })
        .isVisible()) &&
      (await win.getByText('B minus A: -68/3 points', { exact: true }).isVisible()) &&
      (await win.getByText(/not a prediction of your UPSC marks/).isVisible())
  )
  await win.getByRole('button', { name: 'Back to PYQ Lab' }).click()
  await win.locator('li[aria-label="Prelims 2023 gs-paper-1"]').waitFor({ state: 'visible' })
  const statementReceipts = () =>
    win.evaluate(async () => {
      const get = (path) => window.jarvis.api({ method: 'GET', path })
      const [practice, review, progress] = await Promise.all([
        get('/pyq/practice/insights'),
        get('/review/stats'),
        get('/gamification/progress')
      ])
      return {
        statuses: [practice.status, review.status, progress.status],
        practice: practice.body,
        review: review.body,
        xp: progress.body.xp_total
      }
    })
  const planReceipt = () =>
    win.evaluate(() =>
      window.jarvis.api({
        method: 'GET',
        path: '/pyq/questions/PRE-2023-GS1-010/three-pass'
      })
    )
  const planBefore = await planReceipt()
  const effectsBefore = await statementReceipts()
  await win.getByRole('button', { name: 'Review Prelims 2023 gs-paper-1' }).click()
  await win.getByRole('button', { name: 'Three-pass plan question 10', exact: true }).click()
  await win
    .getByText('No progression plan is enrolled for this exact question.', { exact: true })
    .waitFor()
  await win.getByRole('button', { name: 'Back to questions' }).click()
  await win.getByRole('button', { name: 'Back to papers' }).click()
  const planAfter = await planReceipt()
  const effectsAfter = await statementReceipts()
  check(
    'opening exact unenrolled three-pass plan is read-only and leaves practice, review and XP untouched',
    planBefore.status === 200 &&
      planBefore.body === null &&
      planAfter.status === 200 &&
      planAfter.body === null &&
      effectsBefore.statuses.every((status) => status === 200) &&
      JSON.stringify(effectsBefore) === JSON.stringify(effectsAfter)
  )
  // The public Phase-0 import does not provide an eligible verified source
  // pair. Exercise the real refusal before introducing a wholly synthetic,
  // isolated native PDF + test-only owner-confirmed PYQ row.
  const noSourceBefore = await statementReceipts()
  await win.getByRole('button', { name: 'Statement count trainer' }).click()
  const unavailable = win.getByText(/No current edition-checked line/)
  await unavailable.waitFor()
  const checkCount = win.getByRole('button', { name: 'Check count' })
  check(
    'real statement trainer refuses missing verified source without leaking a key',
    (await unavailable.isVisible()) &&
      (await checkCount.count()) === 0 &&
      (await win.getByRole('list', { name: 'Statement verdicts' }).count()) === 0 &&
      JSON.stringify(noSourceBefore) === JSON.stringify(await statementReceipts())
  )
  const trainerLines = [
    'The Zoraflex archive stores 17 fictional boxes for the training exercise.',
    'The Zoraflex archive has 28 painted wooden signs for the fictional exercise.',
    'The Zoraflex archive lists 39 invented markers in the practice register.',
    'The Zoraflex archive contains 50 sample folders on an imaginary shelf.'
  ]
  const trainerPdf = path.join(userData, 'e2e-zoraflex.pdf')
  writeFileSync(trainerPdf, tinyPdf(trainerLines))
  const trainerNative = await win.evaluate(async (p) => {
    const api = window.jarvis.api
    const doc = await api({ method: 'POST', path: '/library/documents', body: { path: p } })
    if (doc.status !== 200) return { doc, chunks: null }
    const chunks = await api({
      method: 'GET',
      path: `/library/documents/${doc.body.id}/pages/1/chunks`
    })
    return { doc, chunks }
  }, trainerPdf)
  if (
    trainerNative.doc.status !== 200 ||
    trainerNative.chunks?.status !== 200 ||
    !trainerNative.chunks.body.length
  )
    throw new Error('Native trainer fixture unavailable')
  // The throwaway profile was created by this script above. No owner DB, live
  // provider, or official paper is touched. Mark synthetic fixtures only;
  // the runtime must still prove the current native bytes and exact cached lines.
  const trainerDbPath = path.join(userData, 'jarvis.db')
  if (!existsSync(trainerDbPath) || !path.basename(userData).startsWith('jarvis-e2e-')) {
    throw new Error('Refusing to seed a non-disposable trainer profile')
  }
  const { DatabaseSync } = await import('node:sqlite')
  const trainerId = 'PRE-2024-GS1-901'
  const fixtureEdit = (fn) => {
    const db = new DatabaseSync(trainerDbPath)
    try {
      db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
      const out = fn(db)
      db.exec('COMMIT')
      return out
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    } finally {
      db.close()
    }
  }
  const sessionId = fixtureEdit((db) => {
    db.prepare(
      "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,status,updated_at) values (?,'prelims',2024,'gs-paper-1',901,1,?,?,?,?,'verified',?)"
    ).run(
      trainerId,
      'Consider the statements about the Zoraflex archive.',
      JSON.stringify(['One', 'Two', 'Three', 'Four']),
      'https://www.upsc.gov.in/synthetic-paper.pdf',
      'd'.repeat(64),
      '2030-01-01T00:00:00Z'
    )
    const chunks = trainerNative.chunks.body
    return db
      .prepare(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,status) values (?,?,?,?,?,'done')"
      )
      .run(
        trainerNative.doc.body.id,
        chunks[0].id,
        chunks.at(-1).id,
        '2030-01-01T00:00:00Z',
        '2030-01-01T00:00:01Z'
      ).lastInsertRowid
  })
  const statementBefore = await statementReceipts()
  await win.getByRole('button', { name: 'Refresh round' }).click()
  const statements = win.getByRole('list', { name: 'Statements', exact: true })
  await statements.waitFor()
  check(
    'native statement anchor is the explicit synthetic fixture',
    await win.getByText(/Anchored to 2024 Prelims GS-I Question 901/).isVisible()
  )
  const shown = await statements.locator(':scope > li > p').allTextContents()
  const expectedCount = shown.filter((line) => trainerLines.includes(line)).length
  const hidden =
    (await checkCount.isDisabled()) &&
    (await win.getByRole('list', { name: 'Statement verdicts' }).count()) === 0 &&
    shown.length === 3 &&
    expectedCount === 2
  await win.getByRole('radio', { name: '2', exact: true }).check()
  await checkCount.click()
  const verdictList = win.getByRole('list', { name: 'Statement verdicts' })
  await verdictList.waitFor()
  const verdicts = await verdictList.getByRole('listitem').allTextContents()
  const matchCount = verdicts.filter((verdict) => verdict.includes('Matches source')).length
  const verdictMatchesNative = verdicts.every((verdict) =>
    trainerLines.some((line) => verdict.includes(`Source (e2e-zoraflex, page 1): “${line}”`))
  )
  const frozenReveal =
    (await win.getByText(/Match count: 2\. You chose 2\./).isVisible()) &&
    (await win.getByRole('radio', { name: '1', exact: true }).isDisabled()) &&
    (await win.getByRole('radio', { name: '2', exact: true }).isChecked()) &&
    (await win.getByRole('radio', { name: '2', exact: true }).isDisabled()) &&
    (await checkCount.count()) === 0
  await win.getByRole('button', { name: 'Next statement round' }).click()
  await checkCount.waitFor()
  const cleared = (await verdictList.count()) === 0 && (await checkCount.isDisabled())
  const statementAfter = await statementReceipts()
  check(
    'real source-match trainer reveals exact native lines, freezes receipt, and records no practice effect or XP',
    hidden &&
      verdicts.length === 3 &&
      matchCount === expectedCount &&
      verdictMatchesNative &&
      frozenReveal &&
      cleared &&
      statementBefore.statuses.every((status) => status === 200) &&
      JSON.stringify(statementBefore) === JSON.stringify(statementAfter)
  )
  await win.getByRole('button', { name: 'Back to PYQ Lab' }).click()
  fixtureEdit((db) => {
    db.prepare('delete from study_session where id=? and document_id=?').run(
      sessionId,
      trainerNative.doc.body.id
    )
    db.prepare('delete from pyq where id=? and stem=?').run(
      trainerId,
      'Consider the statements about the Zoraflex archive.'
    )
  })
  await win.locator('li[aria-label="Prelims 2023 gs-paper-1"]').waitFor({ state: 'visible' })
  const missingReceipt = await win.evaluate(async () => {
    const api = window.jarvis.api
    const before = await api({ method: 'GET', path: '/pyq/practice/insights' })
    const refused = await api({
      method: 'GET',
      path: '/pyq/practice/00000000-0000-0000-0000-000000000001/sources'
    })
    const after = await api({ method: 'GET', path: '/pyq/practice/insights' })
    return { before, refused, after }
  })
  check(
    'real bridge refuses missing PYQ receipt-bound source handoff without altering practice',
    missingReceipt.before.status === 200 &&
      missingReceipt.after.status === 200 &&
      missingReceipt.refused.status === 404 &&
      !('saved' in missingReceipt.refused.body) &&
      !('suggestions' in missingReceipt.refused.body) &&
      JSON.stringify(missingReceipt.before.body) === JSON.stringify(missingReceipt.after.body)
  )
  const tagged = await win.evaluate(async () => {
    const sug = await window.jarvis.api({
      method: 'POST',
      path: '/pyq/questions/PRE-2023-GS1-010/suggest-tags'
    })
    const q = await window.jarvis.api({ method: 'GET', path: '/pyq/questions/PRE-2023-GS1-010' })
    return { status: sug.status, tags: q.body.tags }
  })
  check(
    'PYQ tag suggestions run offline (keyword fallback) and stay suggestions until accepted',
    tagged.status === 200 && tagged.tags.every((t) => t.status === 'suggested'),
    JSON.stringify(tagged.tags.map((t) => t.source))
  )
  const newStudy = await win.evaluate(async () => {
    const bridge = window.jarvis
    const url = 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001'
    const xml =
      '<rss version="2.0"><channel><item><title>Fictional local study headline</title><link>' +
      url +
      '</link><pubDate>Thu, 31 Dec 2026 18:31:00 +0000</pubDate></item></channel></rss>'
    const imported = await bridge.api({
      method: 'POST',
      path: '/current-affairs/import/pib-press-releases',
      body: { xml }
    })
    const tracked = await bridge.api({
      method: 'PUT',
      path: '/current-affairs/tracker',
      body: {
        source_id: 'pib-press-releases',
        url,
        category: 'report',
        note: 'Private synthetic note',
        record_id: null,
        revision: null,
        confirm: true
      }
    })
    const started = await bridge.api({
      method: 'POST',
      path: '/mains/attempts',
      body: { prompt: 'Describe one fictional policy trade-off.', marks: 10 }
    })
    const saved = await bridge.api({
      method: 'PUT',
      path: `/mains/attempts/${started.body.id}/draft`,
      body: { revision: 0, answer: 'A fictional alternate process reduces delay.' }
    })
    const active = await bridge.api({ method: 'GET', path: '/mains/attempts/active' })
    const bank = await bridge.api({
      method: 'POST',
      path: '/mains/questions',
      body: {
        prompt: 'Explain an invented study-planning trade-off.',
        topic: 'Fictional practice',
        marks: 10,
        provenance: 'manual-authored',
        attribution: '',
        allow_private_use: false
      }
    })
    return { imported, tracked, started, saved, active, bank }
  })
  check(
    'CA import and private owner-labelled tracker through actual bridge',
    newStudy.imported.status === 200 &&
      newStudy.imported.body.inserted === 1 &&
      newStudy.tracked.status === 200 &&
      newStudy.tracked.body.classification === 'owner-labelled'
  )
  check(
    'Mains draft persists with original deadline through actual bridge',
    newStudy.started.status === 201 &&
      newStudy.saved.status === 200 &&
      newStudy.active.body.answer === 'A fictional alternate process reduces delay.' &&
      newStudy.active.body.deadline_ms === newStudy.started.body.deadline_ms
  )
  await win.click('nav[aria-label="Main"] a[href="#/ca"]')
  check(
    'CA screen shows the imported fictional headline',
    await win
      .locator('[aria-label="Headline digest"]')
      .getByText('Fictional local study headline')
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false)
  )
  const publisherRequests = []
  const observePublisher = (request) => {
    if (/\bpib\.gov\.in\b/i.test(request.url())) publisherRequests.push(request.url())
  }
  win.on('request', observePublisher)
  const caEvidence = () =>
    win.evaluate(async () => {
      const related = await window.jarvis.api({
        method: 'POST',
        path: '/current-affairs/related',
        body: {
          source_id: 'pib-press-releases',
          url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001',
          search: 'Polity Constitution'
        }
      })
      const coverage = await window.jarvis.api({ method: 'GET', path: '/coverage/nodes' })
      return { related, coverage }
    })
  const caBefore = await caEvidence()
  await win.getByRole('button', { name: 'Find local study links' }).click()
  const localLinks = win.getByRole('region', { name: 'Local study links' })
  await localLinks.getByLabel('Search your local study material').fill('Polity Constitution')
  await localLinks.getByRole('button', { name: 'Search local material' }).click()
  const node = localLinks
    .getByRole('listitem')
    .filter({ has: win.getByText('Polity & Constitution', { exact: true }) })
  await node.getByRole('button', { name: 'Link syllabus topic' }).waitFor()
  const noUnconfirmedEvidence =
    (await localLinks.getByText('Static study evidence', { exact: true }).count()) === 0
  await node.getByRole('button', { name: 'Link syllabus topic' }).click()
  await node.getByText('Saved by you', { exact: true }).waitFor()
  await node.getByText('Static study evidence', { exact: true }).waitFor()
  const caAfter = await caEvidence()
  win.off('request', observePublisher)
  const savedNode = caAfter.related.body.saved[0]
  check(
    'real CA link shows checked static evidence only for the explicitly confirmed node',
    caBefore.related.status === 200 &&
      caBefore.related.body.saved.length === 0 &&
      noUnconfirmedEvidence &&
      caAfter.related.status === 200 &&
      caAfter.related.body.saved.length === 1 &&
      savedNode?.target_id === 'gs2.polity' &&
      savedNode.kind === 'node' &&
      savedNode.static_evidence?.verified_pages === 0 &&
      savedNode.static_evidence.verified_sessions === 0 &&
      (await node
        .getByText(/0 verified-equivalent pages · 0 passed source-check sessions/)
        .isVisible()) &&
      (await node.getByText(/not proof of understanding or article correctness/).isVisible()) &&
      caBefore.coverage.status === 200 &&
      caAfter.coverage.status === 200 &&
      JSON.stringify(caBefore.coverage.body) === JSON.stringify(caAfter.coverage.body) &&
      publisherRequests.length === 0
  )
  const linkedChunk = found.body[0]
  const passageRef = {
    source_id: 'pib-press-releases',
    url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001',
    target_id: String(linkedChunk.id)
  }
  const passageLink = await win.evaluate(async (ref) => {
    const api = window.jarvis.api
    const pending = await api({
      method: 'POST',
      path: '/current-affairs/related/verify-passage',
      body: ref
    })
    const linked = await api({
      method: 'PUT',
      path: '/current-affairs/related/link',
      body: { ...ref, kind: 'chunk', confirm: true }
    })
    return { pending, linked }
  }, passageRef)
  await localLinks.getByRole('button', { name: 'Search local material' }).click()
  const linkedRow = localLinks.getByRole('listitem').filter({
    has: win.getByText('e2e-polity · Page 1', { exact: true })
  })
  await linkedRow.getByRole('button', { name: 'Verify selected linked passage' }).waitFor()
  const quoteHidden = (await linkedRow.locator('blockquote').count()) === 0
  const passageReceipts = () =>
    win.evaluate(async (ref) => {
      const api = window.jarvis.api
      const related = await api({
        method: 'POST',
        path: '/current-affairs/related',
        body: { source_id: ref.source_id, url: ref.url }
      })
      const coverage = await api({ method: 'GET', path: '/coverage/nodes' })
      const progress = await api({ method: 'GET', path: '/gamification/progress' })
      return { related, coverage, xp: progress.body.xp_total, progressStatus: progress.status }
    }, passageRef)
  const passageBefore = await passageReceipts()
  await linkedRow.getByRole('button', { name: 'Verify selected linked passage' }).click()
  const localQuote = linkedRow.locator('blockquote')
  await localQuote.waitFor()
  const actualQuote = await localQuote.textContent()
  const bookDigest = createHash('sha256').update(readFileSync(pdfPath)).digest('hex')
  const shownDigest = await linkedRow.locator('code').textContent()
  const passageAfter = await passageReceipts()
  check(
    'real linked CA passage shows exactly the confirmed bounded PDF quote and file hash without mutation',
    passageLink.pending.status === 200 &&
      passageLink.pending.body.status === 'pending' &&
      passageLink.pending.body.passage === null &&
      passageLink.linked.status === 200 &&
      passageLink.linked.body.saved.length === 2 &&
      quoteHidden &&
      linkedChunk.document_id === added.body.id &&
      actualQuote === linkedChunk.text.slice(0, 480) &&
      shownDigest === bookDigest &&
      (await linkedRow
        .getByText(/Verified local PDF text, not article or legal facts/)
        .isVisible()) &&
      passageBefore.related.status === 200 &&
      passageBefore.coverage.status === 200 &&
      passageBefore.progressStatus === 200 &&
      JSON.stringify(passageBefore) === JSON.stringify(passageAfter)
  )
  await caEditionSmoke(win, localLinks, check)
  await win.click('nav[aria-label="Main"] a[href="#/mains"]')
  check(
    'Mains screen shows the saved fictional prompt',
    await win
      // Real-paper rendering prints "(Answer in 150 words)" after the prompt in the same element.
      .getByText(/^Describe one fictional policy trade-off\. \(Answer in 150 words\)$/)
      .first()
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false)
  )
  const activeMains = () =>
    win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/mains/attempts/active' }))
  const mainsBefore = await activeMains()
  await win.getByText('Directive coach', { exact: true }).click()
  await win.getByText('Suggested starting point: Describe', { exact: true }).waitFor()
  await win
    .locator('details')
    .filter({ has: win.getByText('Directive coach', { exact: true }) })
    .getByRole('combobox')
    .selectOption('Analyse')
  await win
    .getByText(
      'Check yourself: Did I explain relationships instead of only describing categories?',
      { exact: true }
    )
    .waitFor()
  const mainsAfter = await activeMains()
  check(
    'real Mains directive coach follows the exact saved prompt without changing attempt',
    mainsBefore.status === 200 &&
      mainsAfter.status === 200 &&
      mainsBefore.body.prompt === 'Describe one fictional policy trade-off.' &&
      mainsBefore.body.answer === 'A fictional alternate process reduces delay.' &&
      ['id', 'revision', 'answer', 'deadline_ms'].every(
        (field) => mainsBefore.body[field] === mainsAfter.body[field]
      )
  )
  const mainsReceipts = () =>
    win.evaluate(async () => {
      const get = (path) => window.jarvis.api({ method: 'GET', path })
      const [active, attempts, questions, progress] = await Promise.all([
        get('/mains/attempts/active'),
        get('/mains/attempts'),
        get('/mains/questions'),
        get('/gamification/progress')
      ])
      return {
        status: [active.status, attempts.status, questions.status, progress.status],
        active: active.body,
        attempts: attempts.body,
        questions: questions.body,
        xp: progress.body.xp_total
      }
    })
  await mainsValueBankSmoke(win, added.body, check, mainsReceipts)
  const drillBefore = await mainsReceipts()
  const bankQuestion = win
    .getByRole('listitem')
    .filter({ hasText: 'Explain an invented study-planning trade-off.' })
  await bankQuestion.getByRole('button', { name: 'Try intro and conclusion drill' }).click()
  const drill = bankQuestion.getByRole('region', { name: 'Private intro and conclusion drill' })
  await drill
    .getByText(
      new RegExp(`Bank question ${newStudy.bank.body.id} · revision ${newStudy.bank.body.revision}`)
    )
    .waitFor()
  await drill.getByLabel('Two-line introduction').fill('A short original opening.')
  await drill.getByLabel('Two-line conclusion').fill('A short original closing.')
  const populated =
    (await drill.getByLabel('Two-line introduction').inputValue()) ===
      'A short original opening.' &&
    (await drill.getByLabel('Two-line conclusion').inputValue()) === 'A short original closing.'
  await drill.getByRole('button', { name: 'Close and discard drill' }).click()
  await bankQuestion.getByRole('button', { name: 'Try intro and conclusion drill' }).click()
  const erased =
    (await drill.getByLabel('Two-line introduction').inputValue()) === '' &&
    (await drill.getByLabel('Two-line conclusion').inputValue()) === ''
  await drill.getByRole('button', { name: 'Close and discard drill' }).click()
  const drillAfter = await mainsReceipts()
  check(
    'real two-line scratch for exact bank revision is discarded without editing timed answer',
    newStudy.bank.status === 201 &&
      populated &&
      erased &&
      drillBefore.status.every((status) => status === 200) &&
      JSON.stringify(drillBefore) === JSON.stringify(drillAfter)
  )

  const oldSize = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getSize()
  )
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await win.waitForFunction(() => innerWidth <= 1200)
  const diagramBefore = await mainsReceipts()
  const diagramRegion = win.getByRole('region', { name: 'Diagram trainer' })
  const diagramToggle = diagramRegion.getByRole('button', { name: 'Diagram trainer' })
  await diagramToggle.click()
  const wideLabel = 'Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢'
  const firstStep = diagramRegion.getByLabel('First step', { exact: true })
  await firstStep.fill(wideLabel)
  // The editable diagram is an accessible group containing keyboard-movable nodes.
  const drawing = diagramRegion.getByRole('group', { name: new RegExp(wideLabel) })
  await drawing.waitFor()
  const movableFirstStep = drawing.getByRole('button', {
    name: 'Move First step node with arrow keys',
    exact: true
  })
  const keyboardNodePresent =
    (await movableFirstStep.isVisible()) &&
    (await movableFirstStep.getAttribute('tabindex')) === '0'
  const drawingProof = await drawing.evaluate((svg) => {
    const box = svg.getBoundingClientRect()
    const region = svg.closest('[role="region"]').getBoundingClientRect()
    const glyphs = [...svg.querySelectorAll('text')]
    return {
      renderedSvg: svg instanceof SVGSVGElement && svg.isConnected,
      fits: box.width > 0 && box.height > 0 && box.left >= region.left && box.right <= region.right,
      fullLabel: glyphs[0].parentElement.querySelector('title').textContent,
      clipped:
        glyphs.length === 3 &&
        glyphs.every((glyph) => {
          const ref = /^url\(#(.+)\)$/.exec(glyph.getAttribute('clip-path') || '')
          const clip = [...svg.querySelectorAll('clipPath')]
            .find((path) => path.id === ref?.[1])
            ?.querySelector('rect')
          const node = glyph.parentElement.querySelector('rect')
          return (
            clip &&
            node &&
            Number(clip.getAttribute('width')) < Number(node.getAttribute('width')) &&
            Number(clip.getAttribute('x')) > Number(node.getAttribute('x')) &&
            glyph.getComputedTextLength() > 0
          )
        })
    }
  })
  await diagramToggle.click()
  await drawing.waitFor({ state: 'detached' })
  await diagramToggle.click()
  const diagramReset = (await firstStep.inputValue()) === 'Cause'
  await diagramToggle.click()
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size),
    oldSize
  )
  const diagramAfter = await mainsReceipts()
  check(
    'real compact diagram renders own-node clips and resets private labels without saved effects',
    keyboardNodePresent &&
      drawingProof.renderedSvg &&
      drawingProof.fits &&
      drawingProof.clipped &&
      drawingProof.fullLabel === wideLabel &&
      diagramReset &&
      diagramBefore.status.every((status) => status === 200) &&
      JSON.stringify(diagramBefore) === JSON.stringify(diagramAfter)
  )
  // The fixture uses an isolated disposable profile. These are real
  // renderer/IPC/sidecar controls, not owner acceptance or actual OS dialogs.
  await win.getByRole('button', { name: 'Specialty outline workshop' }).click()
  await win
    .getByLabel('Practice question', { exact: true })
    .fill('Compare two fictional ways to allocate study time.')
  await win.getByLabel('Question directive', { exact: true }).fill('Compare')
  await win
    .getByLabel('Relevant concept', { exact: true })
    .fill('Cost of delay, a hypothetical example')
  await win.getByRole('checkbox', { name: /private use/ }).check()
  await win.getByRole('button', { name: 'Save private outline' }).click()
  await win.getByText('Private outline saved.').waitFor({ state: 'visible' })
  const outline = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/mains/outlines/sociology' })
  )
  check(
    'real specialty outline UI saves private notes without grade',
    outline.status === 200 &&
      outline.body.draft.notes.directive === 'Compare' &&
      !('score' in outline.body.draft)
  )
  const attachment = await win.evaluate(
    async ({ id, revision }) => {
      const api = window.jarvis.api
      const path = `/mains/attempts/${id}`
      const submit = await api({
        method: 'POST',
        path: path + '/submit',
        body: { revision, answer: 'A fictional alternate process reduces delay.' }
      })
      const search = await api({
        method: 'POST',
        path: path + '/evidence/search',
        body: { q: 'equality' }
      })
      const attach = await api({
        method: 'POST',
        path: path + '/evidence',
        body: { ...search.body[0], confirm: true }
      })
      const list = await api({ method: 'GET', path: path + '/evidence' })
      const verify = await api({
        method: 'POST',
        path: path + '/evidence/' + attach.body.id + '/verify'
      })
      return { submit, attach, list, verify }
    },
    { id: newStudy.started.body.id, revision: newStudy.saved.body.revision }
  )
  check(
    'real local citation through bridge, metadata list hides private excerpt until checked',
    attachment.submit.status === 200 &&
      attachment.attach.status === 201 &&
      attachment.list.body[0].excerpt === null &&
      attachment.verify.body.edition_status === 'verified-local-edition' &&
      attachment.verify.body.excerpt.includes('equality')
  )
  await mainsSourceQuestionSmoke(win, added.body, check, mainsReceipts)
  await mainsFullPaperSmoke(win, check, mainsReceipts, (questions) =>
    mainsNonGsSmoke(win, questions, check, mainsReceipts)
  )
  await mainsEssaySmoke(win, check, mainsReceipts)
  await mainsArchiveSmoke(win, pdfPath, check, mainsReceipts)
  await mainsArchiveAssociationSmoke(win, pdfPath, added.body, check, mainsReceipts)
  await win.click('nav[aria-label="Main"] a[href="#/settings"]')
  // Observe an actual nonempty synthetic category, then cancel; no UI deletion.
  const privacyReceipts = () =>
    win.evaluate(async () => {
      const [summary, progress] = await Promise.all([
        window.jarvis.api({ method: 'GET', path: '/privacy/summary' }),
        window.jarvis.api({ method: 'GET', path: '/gamification/progress' })
      ])
      return { summary, progressStatus: progress.status, xp: progress.body.xp_total }
    })
  const privateBefore = await privacyReceipts()
  const history = privateBefore.summary.body.categories.find(
    (category) => category.id === 'study_history'
  )
  const otherCategory = privateBefore.summary.body.categories.find(
    (category) => category.id !== history.id && category.count > 0
  )
  const privacyOpener = win.getByRole('button', { name: `Delete ${history.title}`, exact: true })
  const otherOpener = win.getByRole('button', {
    name: `Delete ${otherCategory.title}`,
    exact: true
  })
  await privacyOpener.waitFor()
  const nonempty =
    history.count > 0 &&
    otherCategory.count > 0 &&
    (await otherOpener.isEnabled()) &&
    (await privacyOpener.isEnabled())
  await privacyOpener.focus()
  await win.keyboard.press('Enter')
  const privacyDialog = win.getByRole('alertdialog', {
    name: `Delete ${history.title}?`,
    exact: true
  })
  await privacyDialog.waitFor()
  const privacyKeep = privacyDialog.getByRole('button', { name: 'Keep my data', exact: true })
  const permanently = privacyDialog.getByRole('button', { name: 'Delete permanently', exact: true })
  const hasFocus = (locator) => locator.evaluate((el) => document.activeElement === el)
  const privacyInertProof = await privacyDialog.evaluate(
    (el, names) => {
      const buttons = Array.from(document.querySelectorAll('button'))
      const byText = (text) => buttons.find((b) => b.textContent.trim() === text)
      const byLabel = (label) => buttons.find((b) => b.getAttribute('aria-label') === label)
      return {
        dialogNotInert: !el.closest('[inert]'),
        nav: Boolean(document.querySelector('nav[aria-label="Main"]')?.closest('[inert]')),
        backup: Boolean(byText('Export private study backup')?.closest('[inert]')),
        restore: Boolean(byText('Restore to a new database')?.closest('[inert]')),
        opener: Boolean(byLabel(names[0])?.closest('[inert]')),
        other: Boolean(byLabel(names[1])?.closest('[inert]'))
      }
    },
    [`Delete ${history.title}`, `Delete ${otherCategory.title}`]
  )
  check(
    'real privacy dialog names exact nonempty category, count and warning with safe default and inert background',
    nonempty &&
      privateBefore.summary.status === 200 &&
      privateBefore.progressStatus === 200 &&
      (await privacyDialog.getAttribute('aria-modal')) === 'true' &&
      (await privacyDialog
        .getByText(`Delete ${history.title}? ${history.count} items will be removed.`, {
          exact: true
        })
        .isVisible()) &&
      (await privacyDialog.getByText(history.warning, { exact: true }).isVisible()) &&
      (await hasFocus(privacyKeep)) &&
      Object.values(privacyInertProof).every(Boolean),
    JSON.stringify(privacyInertProof)
  )
  // Native Tab traversal is deliberately non-destructive: never press Enter or Space
  // on the confirmation action. The second nonempty category remains inaccessible.
  await win.keyboard.press('Tab')
  const firstWrap = await hasFocus(permanently)
  await win.keyboard.press('Shift+Tab')
  const backwards = await hasFocus(privacyKeep)
  await win.keyboard.press('Shift+Tab')
  const reverseWrap = await hasFocus(permanently)
  await win.keyboard.press('Tab')
  const forward = await hasFocus(privacyKeep)
  check(
    'real native privacy Tab and Shift-Tab remain in exact dialog without changing selected category',
    firstWrap &&
      backwards &&
      reverseWrap &&
      forward &&
      (await privacyDialog.isVisible()) &&
      (await win.getByRole('alertdialog').count()) === 1 &&
      (await win
        .getByRole('alertdialog', { name: `Delete ${otherCategory.title}?`, exact: true })
        .count()) === 0
  )
  await win.keyboard.press('Escape')
  await privacyDialog.waitFor({ state: 'detached' })
  const privateAfter = await privacyReceipts()
  check(
    'Escape cancels real privacy confirmation, restores opener and preserves summary and XP',
    (await hasFocus(privacyOpener)) &&
      (await privacyOpener.isEnabled()) &&
      (await otherOpener.isEnabled()) &&
      !(await nativeNav.evaluate((el) => Boolean(el.closest('[inert]')))) &&
      JSON.stringify(privateBefore) === JSON.stringify(privateAfter)
  )
  const backup = path.join(userData, 'synthetic-private-backup.zip')
  const exportButton = win.getByRole('button', { name: 'Export private study backup' })
  await exportButton.waitFor()
  // Synthetic dialog adapters preserve the dedicated main-to-sidecar authority
  // flow; no real owner files or dialog confirmation are involved here.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  })
  await exportButton.click()
  await win.getByText('Backup cancelled.').waitFor({ state: 'visible' })
  check('synthetic native confirm Cancel creates no ZIP', !existsSync(backup))
  const unauthorized = await win.evaluate(
    (output) => window.jarvis.api({ method: 'POST', path: '/privacy/backup', body: { output } }),
    backup
  )
  check(
    'ordinary renderer API cannot authorize backup',
    unauthorized.status === 403 && !existsSync(backup)
  )
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, backup)
  await exportButton.click()
  await win.getByText('Backup saved', { exact: true }).waitFor({ state: 'visible' })
  check(
    'native-flow test adapters export actual private ZIP via cap-protected sidecar',
    existsSync(backup)
  )
  await exportButton.click()
  await win.getByText('Choose a new ZIP filename.', { exact: false }).waitFor({ state: 'visible' })
  check('native-flow test adapters refuse to overwrite existing ZIP', existsSync(backup))
  // Restore test is outside the active synthetic profile. Native dialog
  // adapters simulate explicit owner choices, never act on owner files.
  const restoreDir = mkdtempSync(path.join(tmpdir(), 'jarvis-restore-smoke-'))
  try {
    const restored = path.join(restoreDir, 'new.db')
    const restoreBtn = win.getByRole('button', { name: 'Restore to a new database' })
    await app.evaluate(({ dialog }, archive) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] })
      dialog.showSaveDialog = async () => ({ canceled: true })
    }, backup)
    await restoreBtn.click()
    await win.getByText('Restore cancelled.').waitFor({ state: 'visible' })
    check('synthetic restore save chooser cancel publishes no database', !existsSync(restored))
    const noAuthority = await win.evaluate(
      (archive) =>
        window.jarvis.api({
          method: 'POST',
          path: '/privacy/backup/inspect',
          body: { archive }
        }),
      backup
    )
    check('ordinary renderer cannot inspect private archive', noAuthority.status === 403)
    const originalLocation = await win.evaluate(() =>
      window.jarvis.api({ method: 'GET', path: '/privacy/summary' })
    )
    await app.evaluate(({ dialog }, output) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: output })
      dialog.showMessageBox = async (_window, options) => {
        dialog._smokeRestoreDetail = (options ?? _window).detail
        return { response: 1, checkboxChecked: false }
      }
    }, restored)
    await restoreBtn.click()
    await win.getByText('New database restored').waitFor({ state: 'visible' })
    // Migrations are numbered without gaps, so the newest file is the schema a new backup must declare.
    const migrations = path.resolve(root, '../sidecar/src/jarvis/db/migrations')
    const schema = Math.max(...readdirSync(migrations).map((name) => parseInt(name, 10) || 0))
    check(
      `actual private backup and restore declares current schema ${schema}`,
      (await app.evaluate(({ dialog }) => dialog._smokeRestoreDetail))?.includes(
        `format 1, schema ${schema},`
      ) === true
    )

    const afterLocation = await win.evaluate(() =>
      window.jarvis.api({ method: 'GET', path: '/privacy/summary' })
    )
    check(
      'cap-protected restore publishes only new DB, active profile unchanged',
      existsSync(restored) &&
        originalLocation.body.locations.data_dir === afterLocation.body.locations.data_dir
    )
    await restoreBtn.click()
    await win
      .getByText('Choose a new database filename', { exact: false })
      .waitFor({ state: 'visible' })
    check('restore refuses overwrite', existsSync(restored))
  } finally {
    rmSync(restoreDir, { recursive: true, force: true })
  }

  const petStatus = await win.evaluate(() => window.jarvis.pet.status())
  check(
    'pet bridge answers (OpenPets itself is optional)',
    typeof petStatus.available === 'boolean' && petStatus.mode === 'coach',
    JSON.stringify(petStatus)
  )
  const focusOff = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/focus/summary' })
  )
  check('Focus Guard is off by default', focusOff.status === 200 && focusOff.body.enabled === false)
  const refusedSamples = await win.evaluate(() =>
    window.jarvis.api({
      method: 'POST',
      path: '/focus/samples',
      body: { samples: [{ category: 'study', app: 'x' }] }
    })
  )
  check('samples are refused while Focus Guard is off', refusedSamples.status === 409)
  await win.evaluate(async () => {
    await window.jarvis.api({
      method: 'PUT',
      path: '/settings',
      body: { focus_guard_enabled: true }
    })
    await window.jarvis.focus.setEnabled(true)
  })
  const accepted = await win.evaluate(() =>
    window.jarvis.api({
      method: 'POST',
      path: '/focus/samples',
      body: { samples: [{ category: 'study', app: 'Acrobat' }] }
    })
  )
  check(
    'samples are accepted once the owner turns it on',
    accepted.status === 200 && accepted.body.stored === 1
  )
  await win.evaluate(async () => {
    await window.jarvis.api({
      method: 'PUT',
      path: '/settings',
      body: { focus_guard_enabled: false }
    })
    await window.jarvis.focus.setEnabled(false)
    await window.jarvis.api({ method: 'DELETE', path: '/privacy/focus?confirm=yes' })
  })
  const privacy = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/privacy/summary' })
  )
  check(
    'privacy summary lists stored data categories',
    privacy.status === 200 &&
      // Features may declare more categories in jarvis/privacy/ext.
      [
        'agent_chats',
        'ai_cache',
        'ask_history',
        'current_affairs',
        'external_mocks',
        'focus',
        'library',
        'mains_practice',
        'mains_questions',
        'opinion_bank',
        'reader_highlights',
        'reader_time',
        'review',
        'study_history'
      ].every((id) => privacy.body.categories.some((c) => c.id === id)) &&
      privacy.body.categories.find((c) => c.id === 'external_mocks')?.count === 0 &&
      privacy.body.categories.find((c) => c.id === 'opinion_bank')?.count === 0 &&
      privacy.body.categories.find((c) => c.id === 'study_history')?.count >= 1
  )
  await win.click('nav[aria-label="Main"] >> text=Today')
  const nextBlock = await win
    .waitForSelector('text=/e2e-polity, page/', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  check('Today offers the next block from the last session', nextBlock)
  const cov = await win.evaluate(() =>
    window.jarvis.api({ method: 'GET', path: '/coverage/nodes' })
  )
  check('coverage endpoint serves every node', cov.status === 200 && cov.body.length > 0)
  const timerGone = await win.evaluate(() => document.querySelector('[role="timer"]') === null)
  check('timer stops when the session ends', timerGone)
  const sessionTags = await win.evaluate(async () => {
    const t = await window.jarvis.api({ method: 'GET', path: '/syllabus/tree' })
    return t.status
  })
  check('syllabus still served after session', sessionTags === 200)
  // Positive control: the full checked gate can still create a card per wrong
  // response and a source-checked vault note. All premises are invented.
  const longSentences = Array.from({ length: 14 }, (_, i) =>
    `This fictional sequence contains ${100 + i} tokens in the simulated archive.`.replace(
      'sequence',
      [
        'series',
        'collection',
        'array',
        'set',
        'chain',
        'list',
        'sample',
        'group',
        'row',
        'batch',
        'bundle',
        'block',
        'entry',
        'table'
      ][i]
    )
  )
  const fullPath = path.join(userData, 'e2e-full.pdf')
  writeFileSync(fullPath, tinyPdf(longSentences))
  const fullGate = await win.evaluate(
    async ({ fullPath, sentences }) => {
      const api = window.jarvis.api
      const added = await api({
        method: 'POST',
        path: '/library/documents',
        body: { path: fullPath }
      })
      const chunks = await api({
        method: 'GET',
        path: `/library/documents/${added.body.id}/pages/1/chunks`
      })
      const begun = await api({
        method: 'POST',
        path: '/sessions',
        body: { document_id: added.body.id, start_chunk_id: chunks.body[0].id }
      })
      const id = begun.body.id
      await api({
        method: 'POST',
        path: `/sessions/${id}/end`,
        body: { end_chunk_id: chunks.body.at(-1).id, focused_seconds: 60 }
      })
      const gate = await api({ method: 'POST', path: `/sessions/${id}/gate` })
      const responses = []
      for (const q of gate.body.questions) {
        const blank = q.stem.replace('Fill in the blank: ', '')
        const answer = q.options.findIndex((o) => sentences.includes(blank.replace('_____', o)))
        if (answer < 0) return { problem: 'no synthetic answer match' }
        responses.push(
          await api({
            method: 'POST',
            path: `/sessions/${id}/gate/answer`,
            body: { question_id: q.id, chosen_index: (answer + 1) % 4, confidence: 'R' }
          })
        )
      }
      const finish = await api({ method: 'POST', path: `/sessions/${id}/gate/finish` })
      const replay = await api({ method: 'POST', path: `/sessions/${id}/gate/finish` })
      const review = await api({ method: 'GET', path: '/review/stats' })
      return { gate, responses, finish, replay, review }
    },
    { fullPath, sentences: [...shortSentences, ...longSentences] }
  )
  check(
    'full checked gate intentionally wrong answers earn cards only once',
    !fullGate.problem &&
      fullGate.gate.body.questions.length >= 10 &&
      fullGate.responses.every((r) => r.status === 200 && r.body.correct === false) &&
      fullGate.finish.status === 200 &&
      fullGate.finish.body.evidence_status === 'source_text_checked' &&
      fullGate.finish.body.correct === 0 &&
      fullGate.finish.body.xp === 0 &&
      JSON.stringify(fullGate.finish.body) === JSON.stringify(fullGate.replay.body) &&
      fullGate.review.body.total_cards === fullGate.gate.body.questions.length
  )
  check(
    'full checked gate writes session and daily vault notes',
    existsSync(path.join(vaultDir, 'JARVIS', 'Sessions')) &&
      readdirSync(path.join(vaultDir, 'JARVIS', 'Sessions')).some((f) => f.endsWith('.md')) &&
      existsSync(path.join(vaultDir, 'JARVIS', 'Daily')) &&
      readdirSync(path.join(vaultDir, 'JARVIS', 'Daily')).some((f) => f.endsWith('.md'))
  )
  // Binding checks use the actual preload/IPC/sidecar, never a fake backend.
  const planBinding = await win.evaluate(async () => {
    const api = window.jarvis.api
    const get = (path) => api({ method: 'GET', path })
    const post = (path, body) => api({ method: 'POST', path, body })
    const pick = (p, free_hours) => ({
      free_hours,
      preview_date: p.body.preview_date,
      preview_digest: p.body.preview_digest
    })
    const before = await get('/planner/status')
    const a = await post('/planner/plan', { free_hours: 3 })
    const stale = await post('/planner/commit', pick(a, 4))
    const afterStale = await get('/planner/status')
    const exact = await post('/planner/commit', pick(a, 3))
    const fresh = await post('/planner/plan', { free_hours: 3 })
    const repeated = await Promise.all([
      post('/planner/commit', pick(fresh, 3)),
      post('/planner/commit', pick(fresh, 3))
    ])
    const after = await get('/planner/status')
    return { before, stale, afterStale, exact, repeated, after }
  })
  check(
    'actual bridge refuses stale daily preview without changing commitment',
    planBinding.stale.status === 409 &&
      JSON.stringify(planBinding.before.body.committed_today) ===
        JSON.stringify(planBinding.afterStale.body.committed_today)
  )
  check(
    'actual bridge accepts exact plan and identical fresh recommits',
    planBinding.exact.status === 200 &&
      planBinding.repeated.every(
        (r) => r.status === 200 && JSON.stringify(r.body) === JSON.stringify(planBinding.exact.body)
      ) &&
      JSON.stringify(planBinding.after.body.committed_today) ===
        JSON.stringify(planBinding.exact.body)
  )
  await nativeNav.getByRole('link', { name: 'Today', exact: true }).click()
  await win.getByRole('button', { name: 'Make plan', exact: true }).click()
  await win.getByRole('button', { name: 'Commit to this plan', exact: true }).click()
  await win.getByText(/Plan committed/).waitFor({ state: 'visible', timeout: 10000 })
  check(
    'actual Today renderer commits its fresh preview',
    await win.getByText(/Plan committed/).isVisible()
  )
  await backwardPlannerSmoke(win, check)

  // FSRS's first Again schedules the new cards in the future. Wait for an
  // actual eligible receipt, bounded, rather than forcing the clock or writing the DB.
  let eligibleCard
  const recoverySnapshot = () =>
    win.evaluate(async () => {
      const [plan, progress] = await Promise.all([
        window.jarvis.api({ method: 'GET', path: '/planner/status' }),
        window.jarvis.api({ method: 'GET', path: '/gamification/progress' })
      ])
      return { plan, progress: { status: progress.status, xp: progress.body.xp_total } }
    })
  const recoveryBefore = await recoverySnapshot()
  const recovery = win.getByRole('region', { name: 'Yesterday recovery preview' })
  const budgetField = recovery.getByLabel('Remaining available minutes today', { exact: true })
  const previewRecovery = recovery.getByRole('button', { name: 'Preview recovery options' })
  const recoveryAPI = (budget) =>
    win.evaluate(
      (remaining_minutes) =>
        window.jarvis.api({
          method: 'POST',
          path: '/planner/recovery',
          body: { remaining_minutes }
        }),
      budget
    )
  const positiveBudget = await recoveryAPI(37)
  await budgetField.fill('37')
  await previewRecovery.click()
  await recovery
    .getByText(`Ordinary plan · ${positiveBudget.body.ordinary.planned_minutes} min`, {
      exact: true
    })
    .waitFor()
  const noDeficit =
    (await recovery
      .getByText('Deficit unknown without a commitment.', { exact: true })
      .isVisible()) && (await recovery.getByText(/No eligible recovery block within/).isVisible())
  const zeroBudget = await recoveryAPI(0)
  await budgetField.fill('0')
  await previewRecovery.click()
  await recovery.getByText('Ordinary plan · 0 min', { exact: true }).waitFor()
  const recoveryAfter = await recoverySnapshot()
  check(
    'real recovery preview honors remaining minutes without inventing deficit or altering commitment',
    positiveBudget.status === 200 &&
      zeroBudget.status === 200 &&
      noDeficit &&
      positiveBudget.body.committed_minutes === null &&
      positiveBudget.body.deficit_minutes === null &&
      positiveBudget.body.recovery === null &&
      positiveBudget.body.allocated_recovery_minutes === 0 &&
      positiveBudget.body.ordinary.free_minutes === 37 &&
      positiveBudget.body.ordinary.blocks.reduce((n, block) => n + block.minutes, 0) ===
        positiveBudget.body.ordinary.planned_minutes &&
      positiveBudget.body.ordinary.planned_minutes <= 37 &&
      zeroBudget.body.ordinary.free_minutes === 0 &&
      zeroBudget.body.ordinary.planned_minutes === 0 &&
      recoveryBefore.plan.status === 200 &&
      recoveryBefore.plan.body.committed_today != null &&
      recoveryBefore.progress.status === 200 &&
      JSON.stringify(recoveryBefore) === JSON.stringify(recoveryAfter)
  )
  const reviewWaitDeadline = Date.now() + 90000
  while (Date.now() < reviewWaitDeadline) {
    const queue = await win.evaluate(() =>
      window.jarvis.api({ method: 'GET', path: '/review/queue' })
    )
    if (queue.status !== 200 || !Array.isArray(queue.body))
      throw new Error('Review queue unavailable')
    if (queue.body.length) {
      eligibleCard = queue.body[0]
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!eligibleCard) throw new Error('No checked gate review card became due within 90 seconds')
  const previewReceipts = () =>
    win.evaluate(async () => {
      const get = (path) => window.jarvis.api({ method: 'GET', path })
      const [queue, weekly, progress, stats] = await Promise.all([
        get('/review/queue'),
        get('/review/weekly'),
        get('/gamification/progress'),
        get('/review/stats')
      ])
      return {
        statuses: [queue.status, weekly.status, progress.status, stats.status],
        queue: queue.body,
        weekly: weekly.body,
        xp: progress.body.xp_total,
        reviewed: stats.body.reviewed_today,
        total: stats.body.total_cards
      }
    })
  const reviewKeyboardBefore = await previewReceipts()
  const testedCard = reviewKeyboardBefore.queue[0]
  const objectiveFixture = await win.evaluate(
    (card) =>
      window.jarvis.api({
        method: 'GET',
        path: `/review/cards/${card.card_id}/preview?revision=${encodeURIComponent(card.revision)}`
      }),
    testedCard
  )
  if (objectiveFixture.status !== 200 || testedCard.answered_index != null)
    throw new Error('Expected a fresh due objective card')
  const wrongIndex = (objectiveFixture.body.answer_index + 1) % testedCard.options.length
  // Enter normal Review via the always-available evening preview action.
  const entry = win.getByRole('region', { name: 'Evening review preview' })
  await entry.getByRole('button', { name: 'Evening review preview' }).click()
  await entry.getByRole('button', { name: 'Open normal Review' }).click()
  const reviewRegion = win.getByRole('region', { name: 'Review', exact: true })
  await reviewRegion.getByText(reviewKeyboardBefore.queue[0].stem, { exact: true }).waitFor()
  await todayLink.focus()
  await win.keyboard.press('1')
  await reviewRegion.focus()
  await win.keyboard.press('Control+2')
  await reviewRegion.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '3',
        bubbles: true,
        repeat: true,
        cancelable: true
      })
    )
  )
  const noBackgroundChoice =
    (await reviewRegion.locator('input[type=radio]:checked').count()) === 0 &&
    (await reviewRegion.getByTestId('verdict').count()) === 0
  await win.keyboard.press(String(wrongIndex + 1))
  await reviewRegion.getByTestId('verdict').waitFor()
  const wrongBound =
    (await reviewRegion.getByTestId('verdict').innerText()).includes('Incorrect') &&
    (await reviewRegion.getByRole('button', { name: /^Easy/i }).isDisabled())
  await todayLink.focus()
  await win.keyboard.press('3')
  await reviewRegion.focus()
  await win.keyboard.press('Control+3')
  await reviewRegion.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '3',
        bubbles: true,
        repeat: true,
        cancelable: true
      })
    )
  )
  await reviewRegion.evaluate((el) => {
    const input = document.createElement('textarea')
    input.id = 'native-review-key-probe'
    el.append(input)
    input.focus()
  })
  await win.keyboard.press('3')
  const reviewEditable = await win.locator('#native-review-key-probe').inputValue()
  await reviewRegion.evaluate((el) => el.querySelector('#native-review-key-probe').remove())
  const reviewKeyboardAfter = await previewReceipts()
  check(
    'real review keys act only inside intentional active region and cannot rate from other origins',
    noBackgroundChoice &&
      reviewEditable === '3' &&
      (await reviewRegion.getByRole('group', { name: 'How well did you remember?' }).isVisible()) &&
      reviewKeyboardBefore.statuses.every((status) => status === 200) &&
      reviewKeyboardAfter.statuses.every((status) => status === 200) &&
      wrongBound &&
      reviewKeyboardBefore.queue.every((card) =>
        reviewKeyboardAfter.queue.some(
          (other) =>
            JSON.stringify(other) ===
            JSON.stringify(
              card.card_id === testedCard.card_id ? { ...card, answered_index: wrongIndex } : card
            )
        )
      ) &&
      reviewKeyboardAfter.weekly.logged_updates === reviewKeyboardBefore.weekly.logged_updates &&
      reviewKeyboardAfter.reviewed === reviewKeyboardBefore.reviewed &&
      reviewKeyboardAfter.xp === reviewKeyboardBefore.xp
  )
  // Leave without rating. The original natural-due CAS assertion below supplies the only rating.
  await nativeNav.getByRole('link', { name: 'Insights', exact: true }).click()
  await nativeNav.getByRole('link', { name: 'Today', exact: true }).click()
  const evening = win.getByRole('region', { name: 'Evening review preview' })
  const toggleEvening = evening.getByRole('button', { name: 'Evening review preview' })
  const previewBefore = await previewReceipts()
  eligibleCard = previewBefore.queue[0]
  if (eligibleCard.card_id !== testedCard.card_id) throw new Error('Due-card fixture changed')
  await toggleEvening.click()
  await evening.getByText(eligibleCard.stem, { exact: true }).waitFor()
  const reveal = evening.getByRole('button', { name: 'Reveal recorded answer' })
  await reveal.waitFor()
  const recorded = evening.getByText(
    `Recorded answer: ${eligibleCard.options[objectiveFixture.body.answer_index]}`,
    { exact: true }
  )
  const hiddenRecorded = (await recorded.count()) === 0
  await reveal.click()
  await recorded.waitFor({ state: 'visible' })
  const previewAfter = await previewReceipts()
  const sameHistory = (a, b) =>
    ['logged_updates', 'distinct_cards', 'non_again_ratings', 'again_or_lapse'].every(
      (field) => a.weekly[field] === b.weekly[field]
    ) &&
    a.xp === b.xp &&
    a.reviewed === b.reviewed &&
    a.total === b.total
  check(
    'real evening recorded-answer preview rechecks exact eligible card and changes no review receipts',
    hiddenRecorded &&
      previewBefore.statuses.every((status) => status === 200) &&
      previewAfter.statuses.every((status) => status === 200) &&
      previewBefore.queue.length > 0 &&
      previewBefore.queue.every((card) =>
        previewAfter.queue.some((other) => JSON.stringify(other) === JSON.stringify(card))
      ) &&
      sameHistory(previewBefore, previewAfter)
  )
  if (process.platform === 'linux')
    await phoneRevisionTsvSmoke(
      app,
      win,
      userData,
      eligibleCard,
      eligibleCard.options[objectiveFixture.body.answer_index],
      check,
      previewReceipts
    )
  await toggleEvening.click()
  await toggleEvening.click()
  await evening.getByText(eligibleCard.stem, { exact: true }).waitFor()
  await reveal.waitFor()
  const reviewBinding = await win.evaluate(async (card) => {
    const api = window.jarvis.api
    const get = (path) => api({ method: 'GET', path })
    const before = await get('/review/weekly')
    const resumed = await api({
      method: 'POST',
      path: `/review/cards/${card.card_id}/answer`,
      body: { chosen_index: card.answered_index, revision: card.revision, resume: true }
    })
    if (resumed.status !== 200 || !/^[a-f0-9]{64}$/.test(resumed.body.answer_receipt))
      throw new Error('Review answer receipt could not be resumed')
    const noToken = await api({
      method: 'POST',
      path: `/review/cards/${card.card_id}/rate`,
      body: { rating: 1, revision: card.revision }
    })
    const rate = (rating) =>
      api({
        method: 'POST',
        path: `/review/cards/${card.card_id}/rate`,
        body: { rating, revision: card.revision, answer_receipt: resumed.body.answer_receipt }
      })
    const invalid = await rate(4)
    const afterInvalid = await get('/review/weekly')
    const results = await Promise.all([rate(1), rate(1)])
    const after = await get('/review/weekly')
    return { before, noToken: noToken.status, invalid, afterInvalid, after, results, card }
  }, eligibleCard)
  check(
    'actual bridge rejects objectively wrong Easy; CAS consumes one Again receipt',
    reviewBinding.noToken === 409 &&
      reviewBinding.invalid.status === 409 &&
      reviewBinding.afterInvalid.body.logged_updates === reviewBinding.before.body.logged_updates &&
      reviewBinding.afterInvalid.body.non_again_ratings ===
        reviewBinding.before.body.non_again_ratings &&
      reviewBinding.results
        .map((r) => r.status)
        .sort()
        .join(',') === '200,409' &&
      reviewBinding.results.some(
        (r) => r.status === 200 && r.body.card_id === reviewBinding.card.card_id
      ) &&
      reviewBinding.after.body.logged_updates === reviewBinding.before.body.logged_updates + 1 &&
      reviewBinding.after.body.non_again_ratings === reviewBinding.before.body.non_again_ratings &&
      reviewBinding.after.body.again_or_lapse === reviewBinding.before.body.again_or_lapse + 1
  )
  const staleBefore = await previewReceipts()
  await reveal.click()
  await evening.getByRole('alert').waitFor()
  const staleAfter = await previewReceipts()
  check(
    'real evening reveal refuses stale card after normal CAS rating without extra effects',
    (await evening.getByText(/This card changed or is no longer eligible/).isVisible()) &&
      (await recorded.count()) === 0 &&
      staleBefore.statuses.every((status) => status === 200) &&
      staleAfter.statuses.every((status) => status === 200) &&
      staleBefore.weekly.logged_updates === reviewBinding.after.body.logged_updates &&
      sameHistory(staleBefore, staleAfter)
  )
  await toggleEvening.click()
  await nativeNav.getByRole('link', { name: 'Insights', exact: true }).click()
  const riskApi = () =>
    win.evaluate(async () => {
      const [risk, weekly] = await Promise.all([
        window.jarvis.api({ method: 'GET', path: '/review/risk' }),
        window.jarvis.api({ method: 'GET', path: '/review/weekly' })
      ])
      return { risk, weekly }
    })
  const riskBefore = await riskApi()
  const riskRegion = win.getByRole('region', { name: 'Forgetting risk estimates' })
  await riskRegion.getByRole('button', { name: 'Load retention estimates' }).click()
  await riskRegion
    .getByText(new RegExp(`^${riskBefore.risk.body.total_cards} eligible cards`))
    .waitFor()
  const riskAfter = await riskApi()
  const counts = (snapshot) =>
    snapshot.groups.map((group) => [group.title, group.cards, group.modeled, group.unknown])
  const groupCounts = await Promise.all(
    riskBefore.risk.body.groups.map(async (group) =>
      riskRegion
        .getByRole('listitem')
        .filter({ hasText: group.title })
        .getByText(new RegExp(`^${group.modeled} modeled · ${group.unknown} unknown`))
        .isVisible()
    )
  )
  check(
    'real retention estimates show eligible modeled counts without adding review history',
    riskBefore.risk.status === 200 &&
      riskAfter.risk.status === 200 &&
      riskBefore.risk.body.total_cards === fullGate.review.body.total_cards &&
      riskBefore.risk.body.total_cards > 0 &&
      riskBefore.risk.body.groups.every((group) => group.modeled + group.unknown === group.cards) &&
      JSON.stringify(counts(riskBefore.risk.body)) ===
        JSON.stringify(counts(riskAfter.risk.body)) &&
      groupCounts.every(Boolean) &&
      (await riskRegion.getByText(/not syllabus mastery or exam predictions/).isVisible()) &&
      riskBefore.weekly.status === 200 &&
      riskAfter.weekly.status === 200 &&
      ['logged_updates', 'distinct_cards', 'non_again_ratings', 'again_or_lapse'].every(
        (field) => riskBefore.weekly.body[field] === riskAfter.weekly.body[field]
      )
  )

  // Exercise the real renderer and sidecar with the disposable profile only.
  // Preview must not mutate the live root; the owner confirm path uses the existing CAS.
  const settingsLink = nativeNav.getByRole('link', { name: 'Settings', exact: true })
  const openMods = async () => {
    await settingsLink.click()
    await win.getByRole('heading', { name: 'Settings', level: 1, exact: true }).waitFor()
    const open = win.getByRole('button', { name: 'Open experience mods' })
    await open.click()
    await win.getByLabel('Theme mode').waitFor()
  }
  const rootTheme = () =>
    win.evaluate(() => {
      const root = document.documentElement
      return {
        bg: root.style.getPropertyValue('--app-bg'),
        fg: root.style.getPropertyValue('--app-fg'),
        accent: root.style.getPropertyValue('--app-accent'),
        font: root.style.getPropertyValue('--app-font'),
        size: root.style.fontSize,
        theme: root.dataset.theme ?? null
      }
    })
  const modsState = () => win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/mods' }))
  const preview = win.getByRole('region', { name: 'Review proposed change' })
  const apply = preview.getByRole('button', { name: 'Apply exact change' })
  const confirmTheme = async () => {
    await preview.waitFor()
    await preview
      .getByRole('checkbox', { name: 'I approve these exact experience changes' })
      .check()
    await apply.click()
    await preview.waitFor({ state: 'detached' })
  }
  await openMods()
  const legacy = await rootTheme()
  const initialMods = await modsState()
  check(
    'synthetic Mods starts with legacy theme and no pending proposal',
    initialMods.status === 200 &&
      initialMods.body.profile.theme === null &&
      initialMods.body.pending === null &&
      legacy.bg === '' &&
      legacy.size === ''
  )
  await win.getByLabel('Theme mode').selectOption('custom')
  for (const [label, value] of [
    ['Background color', '#FFFFFF'],
    ['Surface color', '#F5F5F5'],
    ['Secondary surface color', '#EEEEEE'],
    ['Text color', '#111111'],
    ['Accent color', '#003366']
  ])
    await win.getByLabel(label, { exact: true }).fill(value)
  await win.getByLabel('Local font').selectOption('source-serif')
  await win.getByLabel('Text size').selectOption('150')
  await win.getByRole('button', { name: 'Preview visual design' }).click()
  await preview.waitFor()
  const pendingTheme = await modsState()
  check(
    'native custom palette preview is exact but does not alter the live root',
    pendingTheme.status === 200 &&
      pendingTheme.body.profile.theme === null &&
      pendingTheme.body.pending?.after.theme.bg === '#FFFFFF' &&
      pendingTheme.body.pending.after.theme.font === 'source-serif' &&
      pendingTheme.body.pending.after.theme.text_scale === 150 &&
      (await apply.isDisabled()) &&
      JSON.stringify(await rootTheme()) === JSON.stringify(legacy)
  )
  await confirmTheme()
  await win.waitForFunction(() => document.documentElement.style.fontSize === '150%')
  const committed = await modsState()
  const committedTheme = await rootTheme()
  check(
    'native explicit theme approval persists custom palette, font and scale',
    committed.status === 200 &&
      committed.body.pending === null &&
      committed.body.profile.theme.bg === '#FFFFFF' &&
      committed.body.can_undo === true &&
      committedTheme.bg === '#FFFFFF' &&
      committedTheme.fg === '#111111' &&
      committedTheme.accent === '#003366' &&
      committedTheme.font.includes('Source Serif 4') &&
      committedTheme.size === '150%'
  )

  // Verify real navigation at the existing compact width without making a new study receipt.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await win.waitForFunction(() => innerWidth <= 1200)
  await nativeNav.getByRole('link', { name: 'Study', exact: true }).click()
  await win.getByRole('button', { name: 'Open e2e-polity' }).click()
  await win.getByRole('region', { name: 'PDF page viewer' }).waitFor()
  const readerControls = await Promise.all(
    ['Page number', 'Zoom out', 'Zoom in', 'Fit width'].map((name) =>
      win
        .getByRole(name === 'Page number' ? 'spinbutton' : 'button', { name, exact: true })
        .evaluate((element) => {
          const box = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          return (
            box.width > 0 &&
            box.height > 0 &&
            box.left >= 0 &&
            box.top >= 0 &&
            box.right <= innerWidth &&
            box.bottom <= innerHeight &&
            style.visibility === 'visible' &&
            style.display !== 'none'
          )
        })
    )
  )
  check(
    'native compact reader controls remain visible and confirmed theme survives navigation',
    readerControls.every(Boolean) &&
      JSON.stringify(await rootTheme()) === JSON.stringify(committedTheme)
  )
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 850))
  await win.waitForFunction(() => innerWidth > 1200)
  await openMods()
  const reread = await modsState()
  check(
    'native settings reload sees same stored theme revision',
    reread.status === 200 &&
      reread.body.revision === committed.body.revision &&
      reread.body.profile.theme.text_scale === 150
  )
  await win.getByLabel('Experience command').fill('/mods undo')
  await win.getByRole('button', { name: 'Preview command' }).click()
  await preview.waitFor()
  check(
    'native Undo preview leaves custom theme unchanged until approval',
    JSON.stringify(await rootTheme()) === JSON.stringify(committedTheme) &&
      (await apply.isDisabled())
  )
  await confirmTheme()
  await win.waitForFunction(() => document.documentElement.style.fontSize === '')
  check(
    'native Undo restores legacy appearance',
    JSON.stringify(await rootTheme()) === JSON.stringify(legacy) &&
      (await modsState()).body.profile.theme === null
  )

  // Prove the preset/reset path separately; neither action uses a model provider.
  await win.getByLabel('Theme mode').selectOption('light')
  await win.getByRole('button', { name: 'Preview visual design' }).click()
  await preview.waitFor()
  check(
    'native Light preset remains a proposal before approval',
    JSON.stringify(await rootTheme()) === JSON.stringify(legacy) && (await apply.isDisabled())
  )
  await confirmTheme()
  await win.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  check(
    'native Light preset applies through local owner confirmation',
    (await modsState()).body.profile.theme.mode === 'light'
  )

  const baselineZoom = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()
  )
  for (const scale of [175, 200]) {
    const beforeLargeScale = await rootTheme()
    await win.getByLabel('Text size').selectOption(String(scale))
    await win.getByRole('button', { name: 'Preview visual design' }).click()
    await preview.waitFor()
    const proposed = await modsState()
    const proposedSample = await preview
      .getByRole('group', { name: 'Study visual sample' })
      .last()
      .evaluate((element) => element.style.fontSize)
    check(
      `native ${scale}% proposal keeps app unchanged and uses absolute sample size`,
      proposed.status === 200 &&
        proposed.body.pending?.after.theme.text_scale === scale &&
        proposedSample === `${(16 * scale) / 100}px` &&
        (await apply.isDisabled()) &&
        JSON.stringify(await rootTheme()) === JSON.stringify(beforeLargeScale)
    )
    await confirmTheme()
    await win.waitForFunction(
      (value) => document.documentElement.style.fontSize === `${value}%`,
      scale
    )
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
    await win.waitForFunction(() => innerWidth <= 1200)
    const windowState = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      return { size: window.getSize(), zoom: window.webContents.getZoomFactor() }
    })
    // getSize() is the outer frame size: Windows adds window borders (1100x700 -> 1102x700).
    const frameSlack = 4
    const isActualSize = (size) =>
      size[0] >= 1100 &&
      size[0] <= 1100 + frameSlack &&
      size[1] >= 700 &&
      size[1] <= 700 + frameSlack
    await nativeNav.getByRole('link', { name: 'Study', exact: true }).click()
    await win.getByRole('button', { name: 'Open e2e-polity' }).click()
    const pageViewer = win.getByRole('region', { name: 'PDF page viewer' })
    await pageViewer.waitFor()
    const bookmarks = win.getByRole('complementary', { name: 'Bookmarks' })
    await bookmarks.waitFor()
    const geometry = await pageViewer.evaluate((element) => {
      const viewer = element.getBoundingClientRect()
      const panel = document.querySelector('.reader-bookmarks')?.getBoundingClientRect()
      const main = document.querySelector('#main-content')
      return {
        stacked: getComputedStyle(element.closest('.reader-workspace')).flexDirection === 'column',
        viewerHeight: viewer.height,
        viewerWidth: viewer.width,
        panelBelow: !!panel && panel.top >= viewer.bottom,
        noShellHorizontalOverflow: !!main && main.scrollWidth <= main.clientWidth + 1,
        rootFont: getComputedStyle(document.documentElement).fontSize
      }
    })
    const startHere = bookmarks
      .getByRole('button', { name: /^Set start bookmark at paragraph [1-9][0-9]*$/ })
      .first()
    await startHere.scrollIntoViewIfNeeded()
    await startHere.focus()
    const focus = await startHere.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return (
        document.activeElement === element &&
        box.top >= 0 &&
        box.bottom <= innerHeight &&
        box.left >= 0 &&
        box.right <= innerWidth
      )
    })
    check(
      `native ${scale}% reader at actual 1100x700 reflows and bookmark remains focusable`,
      isActualSize(windowState.size) &&
        windowState.zoom === baselineZoom &&
        geometry.stacked &&
        geometry.viewerHeight >= 240 &&
        geometry.viewerWidth > 0 &&
        geometry.panelBelow &&
        geometry.noShellHorizontalOverflow &&
        geometry.rootFont === `${(16 * scale) / 100}px` &&
        focus,
      JSON.stringify(geometry)
    )
    await openMods()
    const pendingDelete = win.getByRole('button', { name: 'Delete Library text' })
    await pendingDelete.click()
    const dialog = win.getByRole('alertdialog', { name: 'Delete Library text?' })
    const keep = dialog.getByRole('button', { name: 'Keep my data' })
    await keep.waitFor()
    await keep.scrollIntoViewIfNeeded()
    const safeDialog = await dialog.evaluate(
      (element) => getComputedStyle(element).overflowY === 'auto'
    )
    const keepInitially = await keep.evaluate((element) => document.activeElement === element)
    await win.keyboard.press('Shift+Tab')
    const confirmFocused = await dialog
      .getByRole('button', { name: 'Delete permanently' })
      .evaluate((element) => document.activeElement === element)
    await win.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    check(
      `native ${scale}% privacy dialog scrolls and traps keyboard focus; Escape cancels`,
      safeDialog &&
        keepInitially &&
        confirmFocused &&
        (await pendingDelete.evaluate((element) => document.activeElement === element))
    )
    check(
      `native ${scale}% committed revision survives navigation`,
      (await modsState()).body.profile.theme.text_scale === scale
    )
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 850))
  await win.waitForFunction(() => innerWidth > 1200)
  await win.getByLabel('Experience command').fill('/mods reset')
  await win.getByRole('button', { name: 'Preview command' }).click()
  await confirmTheme()
  await win.waitForFunction(() => document.documentElement.style.fontSize === '')
  const resetMods = await modsState()
  check(
    'native Reset returns exact legacy theme and leaves no pending proposal',
    resetMods.status === 200 &&
      resetMods.body.profile.theme === null &&
      resetMods.body.pending === null &&
      JSON.stringify(await rootTheme()) === JSON.stringify(legacy)
  )

  await modsLocaleSmoke(win, check)
  await upscNoticeSmoke(win, check)
  await adaptiveInterviewSmoke(win, check)
  await pyqLabSmoke(win, check)
  await citationHighlightSmoke(win, userData, tinyPdf, check)
  await scannedReaderSmoke(win, userData, check)
  await askCitationSmoke(win, userData, tinyPdf, check)
  await win.click('text=Syllabus')
  const banner = await win.locator('[role=alert]').count()
  check('no error banner', banner === 0)
  check('preload bridge present', (await win.evaluate(() => typeof window.jarvis)) === 'object')
} catch (e) {
  console.error(e)
  failed = true
} finally {
  await app.close()
}
if (process.platform !== 'win32') {
  await new Promise((r) => setTimeout(r, 1500))
  const left = sidecars()
    .filter((pid) => !sidecarsBefore.includes(pid))
    .join(' ')
  check('sidecar stopped with the app', left === '', left)
}
rmSync(userData, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
