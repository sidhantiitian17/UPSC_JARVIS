import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TopperTraining } from './topper-training'
const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const metrics = (words: number): Record<string, unknown> => ({
  word_count: words,
  marks: 15,
  target_words: 250,
  words_per_mark: 4,
  word_band: 'under',
  sentences: 4,
  average_sentence_words: 15,
  long_sentences: 0,
  intro: {
    words: 30,
    share_percent: 50,
    sentences: 1,
    style: 'general',
    template: ['general'],
    quote: 'Federalism is important.'
  },
  structure: {
    paragraphs: 3,
    points: 0,
    headings: 0,
    body_paragraphs: 1,
    longest_paragraph_words: 30,
    average_point_words: null
  },
  facts: { claims: 0, per_100_words: 0, examples: [] },
  diagram: { mentioned: false, kinds: [], quote: null },
  conclusion: { words: 4, share_percent: 7, style: 'general', quote: 'So federalism is good.' },
  directive: {
    names: ['critically analyse'],
    met: [],
    missing: ['needs limits'],
    missing_question_terms: []
  }
})

vi.mock('../reader/pdfjs-engine', () => ({
  pdfjsEngine: {
    open: vi.fn(async () => ({
      getPage: vi.fn(async () => ({
        baseWidth: 600,
        render: vi.fn(async (canvas: HTMLCanvasElement) => {
          canvas.style.width = '800px'
          canvas.style.height = '1200px'
        })
      })),
      destroy: vi.fn(),
      numPages: 2
    }))
  }
}))

const training = {
  id: 7,
  topic: 'federalism',
  question: 'Critically analyse federalism in India.',
  marks: 15,
  target_words: 250,
  user_name: 'Test User',
  topper_label: 'Fake Topper',
  topper_copy_key: 'abc',
  topper_page: 12,
  topper_text: 'Federalism is the division of powers.',
  user_answer: '',
  status: 'draft',
  analysis: null,
  scan: null,
  created_at: '2026-12-28T00:00:00Z',
  updated_at: '2026-12-28T00:00:00Z'
}

const report = {
  basis: 'topper-text',
  basis_note: 'Counted against Fake Topper for the same question.',
  topper_label: 'Fake Topper',
  mine: metrics(60),
  topper: metrics(120),
  score: {
    practice_score: 6.5,
    marks: 15,
    label: 'Practice score counted from the answer\u2019s pattern. It is not UPSC marks.',
    components: [
      { kind: 'facts', earned: 0, possible: 20, counted: true, how: '0 fact sentences found.' }
    ]
  },
  corpus: {
    copies: 204,
    toppers: 107,
    years: '2013-2025',
    by_year: { '2019': 7, '2025': 36 },
    by_paper: { GS1: 23, GS2: 26, GS3: 27, GS4: 27, Essay: 31, Optional: 65, GS: 5 },
    optional_subjects: { History: 8, Philosophy: 5, 'Public Administration': 11 },
    median_booklet_pages: { GS1: 54, Essay: 30 },
    gaps: ['No 2010-2012 topper copy was found.'],
    note: 'Coaching test-series booklets, not UPSC evaluated copies.',
    focus: null,
    focus_copies: null
  },
  lacks: [{ kind: 'facts', text: 'Fact density is below the basis.', mine: '0', basis: '3' }],
  guidance: [{ step: 'introduction', change: 'Define the term in about 30 words.' }],
  dots: [
    {
      id: 'dot-1',
      kind: 'introduction',
      title: 'Introduction',
      review: 'Define the term first.',
      quote: 'Federalism is important.',
      char_start: 0,
      char_end: 24,
      placed: true,
      page: 1,
      box: [10, 20, 40, 12],
      page_width: 1000,
      page_height: 1400
    },
    {
      id: 'dot-2',
      kind: 'diagram',
      title: 'Diagram',
      review: 'The topper used a flowchart; yours has none.',
      quote: null,
      char_start: null,
      char_end: null,
      placed: false,
      page: null,
      box: null,
      page_width: null,
      page_height: null
    }
  ]
}

import { buildSlots } from '../slot-files'
import { ScreenSlots } from '../screen-slots'
import { LocaleProvider } from '../i18n/locale-context'

async function setupTrial(
  mode: 'png' | 'pdf' = 'png',
  unavailable = false,
  options: {
    staleFile?: boolean
    delayedFile?: Promise<void>
    staleAnalysis?: boolean
    partialRead?: boolean
  } = {}
): Promise<{
  user: ReturnType<typeof userEvent.setup>
  view: ReturnType<typeof render>
  calls: { method: string; path: string; body?: unknown }[]
}> {
  let uploadCount = 0
  const calls: { method: string; path: string; body?: unknown }[] = []
  let lastScan: { revision: string; [key: string]: unknown }
  let acceptedAnswer = ''
  let hasReport = false
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    calls.push(req)
    if (req.path.endsWith('/question'))
      return {
        status: 200,
        body: {
          items: [
            {
              question: training.question,
              match: 'similar',
              topper_label: 'Fake Topper',
              topper_copy_key: 'abc',
              topper_page: 12,
              url: 'https://example.invalid/copy.pdf'
            }
          ]
        }
      }
    if (req.method === 'POST' && req.path === '/mains/topper-training')
      return { status: 201, body: training }
    if (req.path.endsWith('/scan')) {
      uploadCount += 1
      hasReport = false
      lastScan = {
        training_id: 7,
        revision: String(uploadCount).repeat(64),
        ocr_status: unavailable ? 'unavailable' : 'read',
        limitations: unavailable
          ? 'The scan is kept, but local OCR could not read it on this computer, so review dots cannot be placed on it.'
          : 'Local OCR machine reading.',
        pages: [
          {
            page: 1,
            kind: mode,
            width: 1000,
            height: 1400,
            ocr_text: unavailable
              ? ''
              : uploadCount >= 2
                ? 'Different replacement image.'
                : 'Federalism is important.',
            confidence: 88,
            words: unavailable
              ? []
              : [{ text: 'Federalism', start: 0, end: 10, confidence: 90, box: [10, 20, 40, 12] }]
          }
        ]
      }
      return { status: 201, body: lastScan }
    }
    if (req.path.endsWith('/scan/accept')) {
      expect(req.body).toEqual({
        expected_scan_revision: lastScan.revision,
        expected_training_updated_at: training.updated_at
      })
      hasReport = false
      acceptedAnswer =
        uploadCount >= 2 ? 'Different replacement image.' : 'Federalism is important.'
      return {
        status: 200,
        body: {
          ...training,
          user_answer: acceptedAnswer,
          scan: lastScan,
          status: hasReport ? 'analysed' : 'draft',
          analysis: hasReport ? report : null
        }
      }
    }
    if (req.method === 'GET' && req.path === '/mains/topper-training/7')
      return {
        status: 200,
        body: {
          ...training,
          user_answer:
            options.staleAnalysis && hasReport ? 'Concurrent changed answer' : acceptedAnswer,
          scan: lastScan,
          status: hasReport ? 'analysed' : 'draft',
          analysis: hasReport ? report : null
        }
      }
    if (req.path.endsWith('/scan/1/file')) {
      if (options.delayedFile) await options.delayedFile
      return {
        status: 200,
        body: {
          revision: options.staleFile ? 'z'.repeat(64) : lastScan.revision,
          kind: mode,
          media_type: mode === 'pdf' ? 'application/pdf' : 'image/png',
          content_base64: 'iVBORw=='
        }
      }
    }
    if (req.path.endsWith('/analyse')) {
      hasReport = true
      return { status: 200, body: report }
    }
    if (req.method === 'GET' && req.path === '/mains/topper-training')
      return {
        status: 200,
        body: { items: [training, { ...training, id: 8, question: 'Second synthetic question' }] }
      }
    if (req.method === 'GET' && req.path === '/mains/topper-training/8')
      return {
        status: 200,
        body: {
          ...training,
          id: 8,
          question: 'Second synthetic question',
          user_answer: 'Saved second attempt'
        }
      }
    if (req.method === 'GET') return { status: 200, body: { items: [] } }
    return { status: 200, body: training }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const user = userEvent.setup()
  const view = render(
    <LocaleProvider locale="en">
      <TopperTraining />
    </LocaleProvider>
  )
  await user.click(screen.getByRole('button', { name: /Open topper training/ }))
  await user.type(screen.getByLabelText(/Topic/), 'federalism')
  await user.click(screen.getByRole('button', { name: /Find a topper question/ }))
  await user.click(await screen.findByRole('button', { name: /Train on this question/ }))
  await user.type(screen.getByLabelText(/Your name/), 'Test User')
  await user.click(screen.getByRole('button', { name: /Start training/ }))
  expect(await screen.findByText(/Critically analyse federalism/)).toBeTruthy()

  const file = new File(
    [new Uint8Array([137, 80, 78, 71])],
    mode === 'pdf' ? 'fixture.pdf' : 'fixture.png',
    {
      type: mode === 'pdf' ? 'application/pdf' : 'image/png'
    }
  )
  await user.upload(screen.getByLabelText(/Upload a scan/), file)

  if (unavailable) {
    expect(await screen.findByText(/Scan kept: 1 page.*OCR unavailable/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Use OCR text as my answer/ })).toBeNull()
    expect(calls.filter((c) => c.path.endsWith('/scan/accept'))).toHaveLength(0)
    return { user, view, calls }
  }
  await screen.findByRole('button', { name: /Use OCR text as my answer/ })
  const field = screen.getByRole('textbox', { name: /Test User.s answer/ }) as HTMLTextAreaElement
  expect(field.value).toBe('')
  expect(calls.filter((c) => c.path.endsWith('/scan/accept'))).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: /Use OCR text as my answer/ }))
  expect(field.value).toBe('Federalism is important.')
  expect(calls.filter((c) => c.path.endsWith('/scan/accept'))).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: /^Analyse$/ }))
  if (options.staleAnalysis) await screen.findByRole('alert')
  else await screen.findByText(/Practice score: 6.5 of 15/)
  if (mode === 'png' && !options.staleFile && !options.delayedFile && !options.staleAnalysis)
    await loadImage()
  return { user, view, calls }
}

it('renders counts, names and verbatim synthetic answers; keeps pin geometry at both zoom steps', async () => {
  const { user } = await setupTrial()
  expect(screen.getByText(/not UPSC marks/)).toBeTruthy()
  expect(screen.getByText(/0 fact sentences found/)).toBeTruthy()
  expect(
    within(screen.getByRole('region', { name: /Test User.s answer/ })).getByText(
      'Federalism is important.'
    )
  ).toBeTruthy()
  expect(
    within(screen.getByRole('region', { name: /Topper.s answer/ })).getByText(
      'Federalism is the division of powers.'
    )
  ).toBeTruthy()
  const dot = await screen.findByRole('button', { name: /Review dot: Introduction/ })
  const scan = screen.getByRole('img', { name: 'My scanned answer' })
  expect(dot.parentElement).toBe(scan.parentElement)
  for (const [action, target] of [
    ['Zoom in', '125%'],
    ['Zoom out', '100%'],
    ['Zoom out', '75%']
  ]) {
    await user.click(screen.getByRole('button', { name: action }))
    expect(scan.parentElement?.style.width).toBe(target)
    expect(parseFloat(dot.style.left)).toBeCloseTo((10 / 1000) * 100)
    expect(parseFloat(dot.style.top)).toBeCloseTo((20 / 1400) * 100)
  }
  await user.click(dot)
  expect(screen.getByText(/Define the term first/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Review dot: Diagram/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: /Diagram.*not on the scan/ }))
  expect(screen.getByText(/no dot is pinned/)).toBeTruthy()
})

it('uses the local PDF canvas and list only in the component fixture', async () => {
  const { user } = await setupTrial('pdf')
  const canvas = await screen.findByRole('img', { name: 'My scanned answer' })
  expect(canvas.tagName).toBe('CANVAS')
  await waitFor(() => {
    expect(canvas.style.width).toBe('100%')
    expect(canvas.style.height).toBe('auto')
  })
  await user.click(screen.getByRole('button', { name: 'Zoom in' }))
  expect(canvas.parentElement?.parentElement?.style.width).toBe('125%')
  expect(canvas.style.height).toBe('auto')
  expect(screen.queryByTitle('My scanned answer')).toBeNull()
  expect(screen.getByText(/Dots are not pinned inside a PDF view/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Review dot:/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: /^Introduction$/ }))
  expect(screen.getByText(/Define the term first/)).toBeTruthy()
})

it('should not show a stale pin after a different image is uploaded', async () => {
  const { user } = await setupTrial()
  await screen.findByRole('button', { name: /Review dot: Introduction/ })
  const replacement = new File(['fake'], 'replacement.png', { type: 'image/png' })
  await user.upload(screen.getByLabelText(/Upload a scan/), replacement)
  await screen.findByText('Different replacement image.')
  expect(screen.queryByRole('button', { name: /Review dot: Introduction/ })).toBeNull()
})

it('should not combine outdated score with newly accepted replacement OCR', async () => {
  const { user } = await setupTrial()
  await user.upload(
    screen.getByLabelText(/Upload a scan/),
    new File(['fake'], 'replacement.png', { type: 'image/png' })
  )
  await screen.findByText('Different replacement image.')
  await user.click(screen.getByRole('button', { name: /Use OCR text as my answer/ }))
  expect(screen.queryByText(/Practice score: 6.5 of 15/)).toBeNull()
})

it('should honor the selected Hindi locale for the practice-score UI', async () => {
  const { view } = await setupTrial()
  view.rerender(
    <LocaleProvider locale="hi">
      <TopperTraining />
    </LocaleProvider>
  )
  expect(screen.queryByText(/Practice score: 6.5 of 15/)).toBeNull()
  expect(screen.getByText(/यह UPSC के अंक नहीं हैं/)).toBeTruthy()
  view.rerender(
    <LocaleProvider locale="en">
      <TopperTraining />
    </LocaleProvider>
  )
  expect(screen.getByText(/Practice score: 6.5 of 15/)).toBeTruthy()
})
it('should not show stale score after editing and blocks loss of unsaved draft', async () => {
  const { user } = await setupTrial()
  const field = screen.getByRole('textbox', { name: /Test User.s answer/ })
  await user.type(field, ' edited')
  expect(screen.queryByText(/Practice score: 6.5 of 15/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Close topper training' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Use OCR text as my answer' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Discard unsaved edits' }))
  expect(screen.getByRole('button', { name: 'Close topper training' })).not.toBeDisabled()
})

it('can be discovered and opened in the real Mains bottom slot', async () => {
  const modules = import.meta.glob('../slots/mains.bottom.30.topper-training.tsx') as Parameters<
    typeof buildSlots
  >[0]
  render(
    <ScreenSlots slots={buildSlots(modules)} screen="mains">
      <p>Mains fixture</p>
    </ScreenSlots>
  )
  const u = userEvent.setup()
  await u.click(await screen.findByRole('button', { name: 'Open topper training' }))
  expect(screen.getByRole('button', { name: 'Find a topper question' })).toBeTruthy()
})
it('honestly keeps the scan without needing to accept absent OCR', async () => {
  await setupTrial('png', true)
})
it('should expose the prior session after close and reopen', async () => {
  const { user, calls } = await setupTrial()
  await user.click(screen.getByRole('button', { name: 'Close topper training' }))
  await user.click(screen.getByRole('button', { name: 'Open topper training' }))
  expect(await screen.findByRole('button', { name: 'Resume attempt 8' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Resume attempt 8' }))
  expect(
    ((await screen.findByRole('textbox', { name: /Test User.s answer/ })) as HTMLTextAreaElement)
      .value
  ).toBe('Saved second attempt')
  expect(calls.some((c) => c.method === 'GET' && c.path === '/mains/topper-training/8')).toBe(true)
})

async function loadImage(): Promise<void> {
  const image = await screen.findByRole('img', { name: 'My scanned answer' })
  Object.defineProperties(image, {
    naturalWidth: { value: 1000, configurable: true },
    naturalHeight: { value: 1400, configurable: true }
  })
  fireEvent.load(image)
}

it('refuses scan bytes from a different revision instead of pinning an old report', async () => {
  await setupTrial('png', false, { staleFile: true })
  expect(await screen.findByText(/scan preview could not be opened/)).toBeTruthy()
  expect(screen.queryByRole('img', { name: 'My scanned answer' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Review dot:/ })).toBeNull()
})
it('a delayed previous attempt scan cannot leak into a different resumed attempt', async () => {
  let finish!: () => void
  const delayedFile = new Promise<void>((resolve) => {
    finish = resolve
  })
  const { user } = await setupTrial('png', false, { delayedFile })
  await user.click(screen.getByRole('button', { name: 'Close topper training' }))
  await user.click(screen.getByRole('button', { name: 'Open topper training' }))
  await user.click(await screen.findByRole('button', { name: 'Resume attempt 8' }))
  await screen.findByDisplayValue('Saved second attempt')
  await act(async () => {
    finish()
    await delayedFile
  })
  expect(screen.queryByRole('img', { name: 'My scanned answer' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Review dot:/ })).toBeNull()
})
it('does not attach a late analysis to an independently changed answer', async () => {
  await setupTrial('png', false, { staleAnalysis: true })
  expect(screen.getByRole('alert')).toHaveTextContent(/saved attempt changed/)
  expect(screen.queryByText(/Practice score: 6.5 of 15/)).toBeNull()
})

it('editing a copied question preserves the owner transcript but drops booklet provenance', async () => {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.path.endsWith('/question'))
      return {
        status: 200,
        body: {
          items: [
            {
              question: training.question,
              match: 'same',
              topper_label: 'Fixture reference',
              topper_copy_key: 'source-key',
              topper_page: 12,
              url: 'https://example.invalid/fixture.pdf'
            }
          ]
        }
      }
    if (req.method === 'POST' && req.path === '/mains/topper-training') {
      expect(req.body).toMatchObject({
        topper_copy_key: null,
        topper_page: null,
        topper_label: null,
        topper_text: 'Owner reference'
      })
      return {
        status: 201,
        body: {
          ...training,
          question: 'Changed question',
          topper_copy_key: null,
          topper_page: null,
          topper_label: null,
          topper_text: 'Owner reference'
        }
      }
    }
    return { status: 200, body: { items: [] } }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const u = userEvent.setup()
  render(<TopperTraining />)
  await u.click(screen.getByRole('button', { name: 'Open topper training' }))
  await u.type(screen.getByLabelText('Topic'), 'test')
  await u.click(screen.getByRole('button', { name: 'Find a topper question' }))
  await u.click(await screen.findByRole('button', { name: 'Train on this question' }))
  await u.type(screen.getByLabelText(/Topper’s answer text/), 'Owner reference')
  await u.clear(screen.getByLabelText('Question'))
  await u.type(screen.getByLabelText('Question'), 'Changed question')
  expect(screen.getByLabelText(/Topper’s answer text/)).toHaveValue('Owner reference')
  await u.click(screen.getByRole('button', { name: 'Start training' }))
  expect(await screen.findByText('Changed question')).toBeTruthy()
})

it('a privacy erase fences delayed saved-attempt reads and clears the view', async () => {
  let resolve!: (value: unknown) => void
  const late = new Promise<unknown>((r) => {
    resolve = r
  })
  const api = vi.fn(() => late)
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const u = userEvent.setup()
  const view = render(<TopperTraining />)
  try {
    await u.click(screen.getByRole('button', { name: 'Open topper training' }))
    expect(api).toHaveBeenCalled()
    gate.privacyPending = true
    view.rerender(<TopperTraining />)
    expect(screen.queryByRole('heading', { name: 'Topper training' })).toBeNull()
    await act(async () => {
      resolve({ status: 200, body: { items: [training] } })
      await late
    })
    gate.privacyPending = false
    gate.privacyRevision++
    view.rerender(<TopperTraining />)
    expect(screen.getByRole('button', { name: 'Open topper training' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Resume attempt 7' })).toBeNull()
    expect(screen.queryByText(training.question)).toBeNull()
  } finally {
    gate.privacyPending = false
    gate.privacyUncertain = false
    gate.privacyRevision = 0
  }
})

it('does not overwrite a refreshed saved list with a stale initial response', async () => {
  let resolve!: (value: unknown) => void
  const stale = new Promise<unknown>((r) => {
    resolve = r
  })
  const api = vi
    .fn()
    .mockImplementationOnce(() => stale)
    .mockResolvedValue({
      status: 200,
      body: { items: [{ ...training, id: 8, question: 'New current attempt' }] }
    })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const u = userEvent.setup()
  render(<TopperTraining />)
  await u.click(screen.getByRole('button', { name: 'Open topper training' }))
  await u.click(screen.getByRole('button', { name: 'Refresh saved attempts' }))
  expect(await screen.findByRole('button', { name: 'Resume attempt 8' })).toBeTruthy()
  await act(async () => {
    resolve({ status: 200, body: { items: [training] } })
    await stale
  })
  expect(screen.queryByRole('button', { name: 'Resume attempt 7' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Resume attempt 8' })).toBeTruthy()
})

it('a recall-only gate hides the attempt without losing a local unsaved draft', async () => {
  const { user, view } = await setupTrial()
  const field = screen.getByRole('textbox', { name: /Test User.s answer/ })
  await user.type(field, ' private draft')
  const edited = (field as HTMLTextAreaElement).value
  try {
    gate.annotationsLocked = true
    view.rerender(
      <LocaleProvider locale="en">
        <TopperTraining />
      </LocaleProvider>
    )
    expect(screen.queryByRole('textbox', { name: /Test User.s answer/ })).toBeNull()
    gate.annotationsLocked = false
    view.rerender(
      <LocaleProvider locale="en">
        <TopperTraining />
      </LocaleProvider>
    )
    expect(screen.getByRole('textbox', { name: /Test User.s answer/ })).toHaveValue(edited)
    expect(screen.getByRole('button', { name: 'Close topper training' })).toBeDisabled()
  } finally {
    gate.annotationsLocked = false
  }
})

it('does not offer OCR acceptance or display partial transcript when backend reports unavailable', async () => {
  const { calls } = await setupTrial('png', true, { partialRead: true })
  expect(screen.queryByText('Partial unaccepted transcription')).toBeNull()
  expect(screen.queryByRole('button', { name: /Use OCR text as my answer/ })).toBeNull()
  expect(calls.filter((c) => c.path.endsWith('/scan/accept'))).toHaveLength(0)
})
