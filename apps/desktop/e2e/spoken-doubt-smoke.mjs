/* eslint-disable @typescript-eslint/explicit-function-return-type -- native JS smoke */
// Run from apps/desktop after building; Linux: xvfb-run -a node e2e/spoken-doubt-smoke.mjs
// Synthetic book, Chromium's synthetic microphone and a stand-in for the speech model. No AI, no download.
// It proves the path from the button to the page, not that real speech is recognised.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const profile = mkdtempSync(path.join(tmpdir(), 'jarvis-doubt-'))
const doubt = 'yaar samajh nahi aa raha ki zenith bill ko kaun certify karta hai'
const lines = [
  'A zenith bill starts in the lower house. The Umpire',
  'certifies whether a bill is a zenith bill.'
]

function pdf(text) {
  const body = `BT /F1 12 Tf 14 TL 50 740 Td ${text.map((l) => `(${l}) Tj T*`).join(' ')} ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const at = objects.map((o, i) => {
    const start = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  const xref = out.length
  return `${out}xref\n0 6\n0000000000 65535 f \n${at.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

// The real worker module with a stand-in for faster-whisper, which writes the language it was given.
const python = path.join(root, '../sidecar/.venv/bin/python')
const speaking = process.platform !== 'win32' && existsSync(python)
const worker = path.join(profile, 'python')
if (speaking) {
  writeFileSync(
    worker,
    `#!${python}
import runpy, sys, types
class Model:
    def __init__(self, *a, **k): pass
    def transcribe(self, samples, language=None, **k):
        assert samples.size > 16000 and abs(samples).max() > 0.01
        return [types.SimpleNamespace(text=f"zenith bill {language}")], None
sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=Model)
assert sys.argv[1:4] == ["-I", "-m", "jarvis.interview.speech"]
sys.argv = ["speech", *sys.argv[4:]]
runpy.run_module("jarvis.interview.speech", run_name="__main__")
`
  )
  chmodSync(worker, 0o755)
  writeFileSync(path.join(profile, 'tokenizer.json'), '{}')
}

async function run(enabled) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      root,
      `--user-data-dir=${path.join(profile, 'data-' + enabled)}`,
      '--use-fake-device-for-media-stream',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
    ],
    cwd: root,
    env: {
      ...process.env,
      JARVIS_INTERVIEW_MIC: enabled ? '1' : '0',
      JARVIS_INTERVIEW_PYTHON: worker,
      JARVIS_INTERVIEW_MODEL: profile
    }
  })
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  const button = (name) => win.getByRole('button', { name, exact: true })
  try {
    await win.waitForSelector('nav[aria-label="Main"]')
    await win.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Study' }).click()
    await button('Ask a doubt').click()
    const box = win.getByRole('textbox', { name: 'Your doubt' })
    await box.waitFor()
    if (enabled) {
      assert(await button('Record my doubt').isDisabled())
      await win.getByLabel('I will speak').selectOption('hi')
      await win.getByLabel('Allow the microphone for this doubt').check()
      await button('Record my doubt').click()
      await button('Stop and write it down').waitFor()
      await win.waitForTimeout(2500)
      await button('Stop and write it down').click()
      await win.waitForFunction(
        () => document.querySelector('textarea')?.value === 'zenith bill hi'
      )
      console.log('PASS spoken words reach the box as an estimate, in the chosen language')
      assert(await button('Record my doubt').isDisabled())
      assert.equal(await win.getByRole('region', { name: 'Hint' }).count(), 0)

      await win.getByLabel('Allow the microphone for this doubt').check()
      await button('Record my doubt').click()
      await button('Stop and write it down').waitFor()
      await win.evaluate(() => window.dispatchEvent(new Event('blur')))
      await win.getByText(/lost focus/).waitFor()
      assert.equal(await box.inputValue(), 'zenith bill hi')
      console.log('PASS losing focus throws the recording away')
      return
    }
    await win.getByText(/Speaking is not set up on this computer/).waitFor()
    assert.equal(await button('Record my doubt').count(), 0)
    console.log('PASS no microphone button while speech is off')

    const book = path.join(profile, 'e2e-doubt-book.pdf')
    writeFileSync(book, pdf(lines))
    const added = await win.evaluate(
      (file) =>
        window.jarvis.api({ method: 'POST', path: '/library/documents', body: { path: file } }),
      book
    )
    assert.equal(added.status, 200)
    await box.fill(doubt)
    await button('Give me a hint').click()
    const hint = win.getByRole('region', { name: 'Hint' })
    await hint.waitFor()
    const said = await hint.innerText()
    assert.match(said, /The ____ certifies whether a bill is a zenith bill\./)
    assert.match(said, /e2e-doubt-book, page 1, paragraph 1/)
    assert.doesNotMatch(said, /Umpire/)
    const chats = () => win.evaluate(() => window.jarvis.api({ method: 'GET', path: '/ask/chats' }))
    assert.equal((await chats()).body.chats.length, 0)
    console.log('PASS typed Hinglish doubt gets a hint without the answer, and nothing is saved')
    if (process.env.DOUBT_EVIDENCE)
      await win.screenshot({ path: path.join(process.env.DOUBT_EVIDENCE, 'doubt-hint.png') })

    await button('Show full answer').click()
    const answer = win.getByRole('region', { name: 'Best passages in your books' })
    await answer.getByText(/Umpire/).waitFor()
    assert.equal((await chats()).body.chats[0].title, doubt)
    console.log('PASS full answer shows the passage with AI off and is saved in Ask Jarvis')
    const voices = await win.evaluate(
      () => speechSynthesis.getVoices().filter((v) => v.localService).length
    )
    if (!voices) assert((await win.getByText(/no Hindi or English voice of its own/).count()) > 0)
    console.log(`INFO ${voices} local voices on this computer`)
    if (process.env.DOUBT_EVIDENCE)
      await win.screenshot({ path: path.join(process.env.DOUBT_EVIDENCE, 'doubt-answer.png') })

    await answer.getByRole('button', { name: /e2e-doubt-book, page 1/ }).click()
    await win.getByLabel('PDF page viewer').waitFor()
    await button('Back to your doubt').click()
    await win.getByRole('region', { name: 'Full answer' }).waitFor()
    console.log('PASS the place opens in the reader and the answer comes back')
  } catch (error) {
    console.error((await win.locator('body').innerText()).slice(0, 3000))
    throw error
  } finally {
    await app.close()
  }
}

try {
  await run(false)
  if (speaking) await run(true)
  else console.log('SKIP recording: no local Python environment')
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
