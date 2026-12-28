import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TopperTraining } from './topper-training'
vi.mock('../reader/pdfjs-engine', () => ({ pdfjsEngine: {} }))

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

it('trains from a topic question to a counted side-by-side report with scan dots and zoom', async () => {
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
      hasReport = false
      lastScan = {
        training_id: 7,
        revision: 'a'.repeat(64),
        ocr_status: 'read',
        limitations: 'Local OCR machine reading.',
        pages: [
          {
            page: 1,
            kind: 'png',
            width: 1000,
            height: 1400,
            ocr_text: 'Federalism is important.',
            confidence: 88,
            words: [
              { text: 'Federalism', start: 0, end: 10, confidence: 90, box: [10, 20, 40, 12] }
            ]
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
      acceptedAnswer = 'Federalism is important.'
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
          user_answer: acceptedAnswer,
          scan: lastScan,
          status: hasReport ? 'analysed' : 'draft',
          analysis: hasReport ? report : null
        }
      }
    if (req.path.endsWith('/scan/1/file'))
      return {
        status: 200,
        body: {
          revision: lastScan.revision,
          kind: 'png',
          media_type: 'image/png',
          content_base64: 'iVBORw=='
        }
      }
    if (req.path.endsWith('/analyse')) {
      hasReport = true
      return { status: 200, body: report }
    }
    if (req.method === 'GET') return { status: 200, body: { items: [] } }
    return { status: 200, body: training }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const user = userEvent.setup()
  render(<TopperTraining />)
  await user.click(screen.getByRole('button', { name: /Open topper training/ }))
  await user.type(screen.getByLabelText(/Topic/), 'federalism')
  await user.click(screen.getByRole('button', { name: /Find a topper question/ }))
  await user.click(await screen.findByRole('button', { name: /Train on this question/ }))
  await user.type(screen.getByLabelText(/Your name/), 'Test User')
  await user.click(screen.getByRole('button', { name: /Start training/ }))
  expect(await screen.findByText(/Critically analyse federalism/)).toBeTruthy()

  const file = new File([new Uint8Array([137, 80, 78, 71])], 'my-answer.png', {
    type: 'image/png'
  })
  await user.upload(screen.getByLabelText(/Upload a scan/), file)
  await user.click(await screen.findByRole('button', { name: /Use OCR text as my answer/ }))
  await user.click(screen.getByRole('button', { name: /^Analyse$/ }))

  expect(await screen.findByText(/Practice score: 6.5 of 15/)).toBeTruthy()
  expect(screen.getByText(/not UPSC marks/)).toBeTruthy()
  expect(screen.getByText(/Fact density is below the basis/)).toBeTruthy()
  expect(screen.getByText(/Define the term in about 30 words/)).toBeTruthy()
  expect(screen.getByText(/204 topper copies, 2013-2025/)).toBeTruthy()
  expect(screen.getByText(/History 8/)).toBeTruthy()
  expect(screen.getByText(/No 2010-2012 topper copy/)).toBeTruthy()
  // Side by side under both names.
  expect(screen.getByRole('heading', { name: /Test User/ })).toBeTruthy()
  expect(screen.getByRole('heading', { name: /Fake Topper/ })).toBeTruthy()
  // Dot on the scan, click shows its review; unplaced dot is listed, not pinned.
  await loadImage()
  await user.click(await screen.findByRole('button', { name: /Review dot: Introduction/ }))
  expect(await screen.findByText(/Define the term first/)).toBeTruthy()
  expect(screen.getByRole('button', { name: /Diagram.*not on the scan/ })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /Zoom in/ }))
  expect(screen.getByText(/125%/)).toBeTruthy()
  expect(calls.some((c) => c.path.endsWith('/analyse'))).toBe(true)
})

async function loadImage(): Promise<void> {
  const image = await screen.findByRole('img', { name: 'My scanned answer' })
  Object.defineProperties(image, {
    naturalWidth: { value: 1000, configurable: true },
    naturalHeight: { value: 1400, configurable: true }
  })
  fireEvent.load(image)
}
