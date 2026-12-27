/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone JS native smoke */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// This is a manual gate, not an automatic launch-smoke replacement. Use a
// disposable, outbound-network-denied runner with local loopback available.
assert.equal(process.env.JARVIS_HINDI_SMOKE_ISOLATED, '1', 'Run in an isolated offline runner')
const { _electron: electron } = await import('playwright-core')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const executablePath = createRequire(import.meta.url)('electron')
const profile = mkdtempSync(path.join(tmpdir(), 'jarvis-e2e-hindi-'))
const screenRoutes = [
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
const outcomes = []
let app
let win

const open = async () => {
  app = await electron.launch({
    executablePath,
    args: [
      root,
      `--user-data-dir=${profile}`,
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root,
    env: { ...process.env, JARVIS_SIDECAR_BIN: '', ELECTRON_RENDERER_URL: '' }
  })
  const win = await app.firstWindow()
  win.setDefaultTimeout(12_000)
  return win
}
const nav = (win, locale) =>
  win.getByRole('navigation', { name: locale === 'hi' ? 'मुख्य नेविगेशन' : 'Main', exact: true })
const button = (win, name) => win.getByRole('button', { name, exact: true })
const heading = (win, name) => win.getByRole('heading', { name, level: 1, exact: true })
const go = async (win, locale, route) => {
  const link = nav(win, locale).locator(`a[href="#/${route}"]`)
  await link.click()
  await win.waitForFunction((hash) => location.hash === hash, `#/${route}`)
}
const api = (win, method, route, body) =>
  win.evaluate(({ method, route, body }) => window.jarvis.api({ method, path: route, body }), {
    method,
    route,
    body
  })
const modLocale = async (win, from, to) => {
  // Experience mods (locale preview/apply) lives on the Settings screen,
  // not the Mods route.
  await go(win, from, 'settings')
  // The panel loads its state only after this explicit open/refresh click;
  // the locale preview buttons do not exist before it.
  await win
    .getByRole('button', {
      name: from === 'en' ? /^(Open|Refresh) experience mods$/ : /^मॉड्स (खोलें|ताज़ा करें)$/
    })
    .click()
  // The Hindi preview button's accessible name carries its "(हिन्दी)" suffix.
  const preview =
    from === 'en' ? 'Preview Hindi controls (हिन्दी)' : 'अंग्रेज़ी नियंत्रणों का पूर्वावलोकन'
  await button(win, preview).click()
  const dialog = win.getByRole('region', {
    name: from === 'en' ? 'Review proposed change' : 'प्रस्तावित बदलाव की समीक्षा करें',
    exact: true
  })
  const approve = dialog.getByRole('checkbox', {
    name:
      from === 'en'
        ? 'I approve these exact experience changes'
        : 'मैं ठीक इन्हीं बदलावों को स्वीकार करता हूँ',
    exact: true
  })
  const apply = button(dialog, from === 'en' ? 'Apply exact change' : 'सटीक बदलाव लागू करें')
  await dialog.waitFor()
  const pending = await api(win, 'GET', '/mods')
  assert.equal(pending.status, 200)
  assert.equal(pending.body.profile.locale, from)
  assert.equal(pending.body.pending?.after.locale, to)
  assert.equal(await apply.isDisabled(), true)
  await approve.check()
  await apply.click()
  await nav(win, to).waitFor()
  const saved = await api(win, 'GET', '/mods')
  assert.equal(saved.status, 200)
  assert.equal(saved.body.profile.locale, to)
  assert.equal(saved.body.pending, null)
}
const probe = async (name, work, gap = '') => {
  try {
    await work()
    outcomes.push({ name, state: gap ? 'PARTIAL' : 'PASS', detail: gap })
  } catch (e) {
    outcomes.push({ name, state: 'FAIL', detail: String(e) })
  }
}
const confirmVisibleText = (locator) =>
  locator.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
    const container = el.closest('main')
    const rect = container?.getBoundingClientRect()
    if (!rect || !rects.length) return false
    // Screen content may scroll vertically. Horizontal overflow or a clipped
    // control is not a successful zoom check. Allow 2px for rounding at scale.
    return (
      container.scrollWidth <= container.clientWidth + 2 &&
      rects.every((r) => r.left >= rect.left - 2 && r.right <= rect.right + 2)
    )
  })
function tinyPdf() {
  const body = 'BT /F1 12 Tf 50 740 Td (Fictional Hindi smoke source) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let doc = '%PDF-1.4\n'
  const offsets = objects.map((value, i) => {
    const offset = doc.length
    doc += `${i + 1} 0 obj\n${value}\nendobj\n`
    return offset
  })
  return (
    doc +
    `xref\n0 6\n0000000000 65535 f \n${offsets
      .map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n')
      .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${doc.length}\n%%EOF\n`
  )
}

try {
  win = await open()
  await nav(win, 'en').waitFor()
  await go(win, 'en', 'settings')
  const offline = win.getByRole('checkbox', { name: 'Offline switch', exact: true })
  try {
    assert.equal(await offline.isChecked(), false, 'Fresh disposable profile must start online')
    // The controlled checkbox updates only after async PUT /study-ai completes.
    // Click exactly once, then observe its actual saved state and banner.
    await offline.click()
    await win
      .getByRole('checkbox', { name: 'Offline switch', exact: true, checked: true })
      .waitFor()
    // The banner re-checks on focus and otherwise only every 15s, longer
    // than the default 12s wait; nudge it and allow one full poll cycle.
    await win.evaluate(() => window.dispatchEvent(new Event('focus')))
    await win.getByText('Offline.', { exact: true }).waitFor({ timeout: 20_000 })
    const net = await api(win, 'GET', '/study-ai')
    assert.equal(net.status, 200)
    assert.equal(net.body.offline, true)
  } catch (error) {
    const alerts = await win
      .getByRole('alert')
      .allTextContents()
      .catch(() => [])
    throw new Error(
      `Offline switch setup failed: ${String(error)}; settings alerts: ${alerts.join(' | ') || 'none'}`,
      { cause: error }
    )
  }

  await modLocale(win, 'en', 'hi')
  outcomes.push({ name: 'mods', state: 'PASS', detail: 'owner-approved locale preview and apply' })
  await app.close()
  app = undefined
  win = await open()
  await nav(win, 'hi').waitFor()
  const restarted = await api(win, 'GET', '/mods')
  assert.equal(restarted.status, 200)
  assert.equal(restarted.body.profile.locale, 'hi')
  const offlineAgain = await api(win, 'GET', '/study-ai')
  assert.equal(offlineAgain.status, 200)
  assert.equal(offlineAgain.body.offline, true)
  outcomes.push({
    name: 'restart',
    state: 'PASS',
    detail: 'Hindi and offline preferences restored'
  })

  const cases = [
    [
      'today',
      'आज',
      async () => {
        await win.getByRole('spinbutton', { name: 'उपलब्ध घंटे', exact: true }).fill('3')
        await button(win, 'योजना बनाएँ').click()
        await button(win, 'इस योजना की पुष्टि करें').waitFor()
      }
    ],
    [
      'study',
      'अध्ययन',
      async () => {
        const pdf = path.join(profile, 'fictional-smoke-source.pdf')
        writeFileSync(pdf, tinyPdf())
        const added = await api(win, 'POST', '/library/documents', { path: pdf })
        assert.equal(added.status, 200)
        assert.equal(added.body.page_count, 1)
        await go(win, 'hi', 'today')
        await go(win, 'hi', 'study')
        await button(win, 'fictional-smoke-source खोलें').click()
        await heading(win, 'fictional-smoke-source').waitFor()
        await button(win, 'चौड़ाई फ़िट करें').click()
        await win.getByRole('spinbutton', { name: 'पृष्ठ संख्या', exact: true }).waitFor()
      },
      'Reader region “PDF page viewer” still has English accessibility text'
    ],
    [
      'syllabus',
      'पाठ्यक्रम',
      async () => {
        const control = button(win, 'हीटमैप')
        await control.click()
        assert.equal(await control.getAttribute('aria-pressed'), 'true')
      },
      'Syllabus Cover controls not exercised'
    ],
    [
      'pyq',
      'PYQ प्रयोगशाला',
      async () => {
        await button(win, 'पिछले वर्षों के प्रश्न खोजें').click()
        await win.getByRole('heading', { name: 'Prelims PYQ खोजें', exact: true }).waitFor()
      }
    ],
    [
      'mains',
      'Mains अभ्यास केंद्र',
      async () => {
        const panel = win.getByRole('region', {
          name: 'Non-GS पेपर प्रारूप का पूर्वावलोकन',
          exact: true
        })
        await panel.getByRole('button', { name: /Non-GS पेपर प्रारूप का पूर्वावलोकन/ }).click()
        await panel.getByLabel('पेपर का प्रारूप', { exact: true }).waitFor()
      }
    ],
    [
      'ca',
      'समसामयिकी',
      async () => {
        const digest = win.getByRole('region', { name: 'सुर्खियों का सार', exact: true })
        // An impossible future fixture day exercises the local saved-headlines
        // query; never click a publisher or check a live news source.
        await digest.getByLabel('प्रकाशन की तारीख (IST)', { exact: true }).fill('2099-01-02')
        await digest
          .getByText('इस तारीख की कोई सुर्खी सहेजी नहीं गई है।', { exact: true })
          .waitFor()
      }
    ],
    [
      'interview',
      'साक्षात्कार कक्ष',
      async () => {
        const checklist = button(win, 'वैकल्पिक तैयारी सूची')
        await checklist.click()
        assert.equal(await checklist.getAttribute('aria-expanded'), 'true')
        await win
          .getByText('शांत जगह चुनें और प्रश्न स्क्रीन आँखों के स्तर पर रखें।', { exact: true })
          .waitFor()
      },
      'Interview panel, audio, camera and real interview flow not certified'
    ],
    [
      'browser',
      'फोकस ब्राउज़र',
      async () => {},
      'Localized heading only; no guest or external page opened'
    ],
    [
      'insights',
      'प्रगति विश्लेषण',
      async () => {
        const minutes = win.getByRole('spinbutton', { name: 'प्रतिदिन अध्ययन मिनट', exact: true })
        const value = Number(await minutes.inputValue())
        await minutes.fill(value === 60 ? '65' : '60')
        const update = button(win, 'योजना अपडेट करें')
        await update.click()
        await update.waitFor({ state: 'detached' })
      }
    ],
    [
      'agent',
      'Agent',
      async () => {},
      'English authored heading; new Agent design pending, no agent started'
    ],
    [
      'settings',
      'सेटिंग्स',
      async () => {
        const hide = button(win, 'साइड पैनल छिपाएँ')
        await hide.click()
        await nav(win, 'hi').waitFor({ state: 'detached' })
        await button(win, 'साइड पैनल दिखाएँ').click()
        await nav(win, 'hi').waitFor()
      },
      'Study AI / Offline switch still English'
    ]
  ]
  assert.deepEqual(
    cases.map(([route]) => route).sort(),
    screenRoutes.filter((route) => route !== 'mods').sort()
  )
  assert.deepEqual(
    (
      await nav(win, 'hi')
        .getByRole('link')
        .evaluateAll((links) => links.map((link) => link.hash.slice(2)))
    ).sort(),
    [...screenRoutes].sort(),
    'Every top-level route must have an explicit probe or declared gap'
  )
  for (const [route, title, action, gap] of cases) {
    await probe(
      route,
      async () => {
        await go(win, 'hi', route)
        await heading(win, title).waitFor()
        await action()
      },
      gap
    )
  }
  // Do not zoom the Focus Browser native guest. This directly sets a test
  // magnification and checks selected authored headings, not the zoom feature.
  await probe(
    '200% layout sampling',
    async () => {
      await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        window.setSize(1360, 850)
        window.webContents.setZoomFactor(2)
      })
      try {
        for (const [route, title] of cases.filter(([route]) =>
          ['today', 'mains', 'settings'].includes(route)
        )) {
          await go(win, 'hi', route)
          const h = heading(win, title)
          await h.waitFor()
          assert(await confirmVisibleText(h), `Selected heading or screen clipped: ${route}`)
        }
      } finally {
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1)
        )
      }
    },
    'sampled three headings; not full visual/clipping coverage'
  )
  await probe('English round trip', async () => {
    await modLocale(win, 'hi', 'en')
    await go(win, 'en', 'today')
    await heading(win, 'Today').waitFor()
  })
} catch (e) {
  const diag = await win
    ?.evaluate(() => {
      const names = [...document.querySelectorAll('button, h1, h2, h3, [role="alert"]')]
        .map((el) => (el.getAttribute('aria-label') || el.textContent || '').trim())
        .filter(Boolean)
        .slice(0, 40)
      return `hash=${location.hash} visible=[${names.join(' | ')}]`
    })
    .catch(() => 'diagnostics unavailable')
  outcomes.push({
    name: 'locale setup / restart',
    state: 'FAIL',
    detail: `${String(e)}; ${diag}`.replaceAll('\n', ' ')
  })
} finally {
  try {
    if (app) await app.close()
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
}
for (const name of screenRoutes) {
  if (!outcomes.some((result) => result.name === name)) {
    outcomes.push({ name, state: 'NOT RUN', detail: 'setup did not reach this route' })
  }
}
for (const { name, state, detail } of outcomes) {
  console.log(`${state}  ${name}${detail ? ': ' + detail : ''}`)
}
if (outcomes.some((result) => ['FAIL', 'NOT RUN'].includes(result.state))) process.exitCode = 1
else if (outcomes.some((result) => result.state === 'PARTIAL')) process.exitCode = 2
