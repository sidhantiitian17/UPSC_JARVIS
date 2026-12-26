import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { DailyDigest } from './daily-digest'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

type Digest = components['schemas']['DailyDigestOut']
type Story = Digest['stories'][number]
type Quiz = components['schemas']['DailyQuizOut']
const DAY = '2026-12-24'
const story = (title: string, more: Partial<Story> = {}): Story => {
  const url = `https://bureau.example/${encodeURIComponent(title)}`
  const source = {
    source_id: 'bureau',
    source_name: 'Fictional Bureau',
    title,
    url,
    published_at: `${DAY}T06:00:00+00:00`,
    provenance: 'publisher_feed' as const
  }
  return {
    source_id: 'bureau',
    url,
    title,
    published_at: source.published_at,
    sources: [source],
    relevance: 3,
    reason: 'Environment: matches your syllabus topic.',
    relevance_by: 'rules',
    rule_relevance: 3,
    in_brief: true,
    publisher_summary: null,
    generated_summary: [],
    linked_topics: [],
    suggested_topics: [],
    read_first: [],
    snapshot: { topic: 'Environment', lines: [], lines_by: 'text', keywords: [] },
    ...more
  }
}
const digest = (stories: Story[], more: Partial<Digest> = {}): Digest => ({
  day: DAY,
  timezone: 'Asia/Kolkata',
  minutes: 35,
  headline_count: stories.length,
  stories,
  pasted: [],
  topics: ['Environment', 'Other'],
  weak_topics: [],
  unlinked_relevant: 0,
  ai_pending: stories.length,
  notice: null,
  ...more
})
const topic = {
  node_id: 'env',
  title: 'Disaster management',
  matched_words: ['disaster'],
  by: 'rules' as const
}

let routes: Record<string, unknown>
beforeEach(() => {
  routes = { 'GET /current-affairs/daily/quiz?day=2026-12-24': null }
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (method, path) => {
      const found = routes[`${method} ${path}`]
      if (found instanceof Error) throw found
      if (found === undefined) throw new ApiError(404, null)
      return found
    })
})

function Host(): React.JSX.Element {
  const [revision, setRevision] = useState(0)
  return (
    <DailyDigest day="" revision={revision} onLinksChanged={() => setRevision((old) => old + 1)} />
  )
}

it('shows the brief first, says why, and keeps the rest one click away', async () => {
  const lead = story('Cyclone plan')
  lead.sources.push({
    ...lead.sources[0]!,
    title: 'Cyclone plan out',
    url: 'https://other.example'
  })
  routes['GET /current-affairs/daily'] = digest([
    lead,
    story('Building opened', { relevance: 1, rule_relevance: 1, in_brief: false })
  ])
  render(<Host />)
  expect(await screen.findByRole('link', { name: 'Cyclone plan' })).toBeVisible()
  expect(screen.getByText('Fictional Bureau · Relevance 3 of 4')).toBeVisible()
  const details = screen.getByText('Details · 1 similar headline merged')
  expect(screen.getByText(/Environment: matches your syllabus topic/)).not.toBeVisible()
  fireEvent.click(details)
  expect(screen.getByText(/Environment: matches your syllabus topic/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Cyclone plan out' })).toBeVisible()
  expect(screen.queryByText('Building opened')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show all (1 more)' }))
  expect(screen.getByRole('link', { name: 'Building opened' })).toBeVisible()
  // Opening the digest asks no model.
  expect(vi.mocked(api).mock.calls.every(([method]) => method === 'GET')).toBe(true)
})

it('shows everything when nothing is relevant', async () => {
  routes['GET /current-affairs/daily'] = digest([
    story('Building opened', { relevance: 1, in_brief: false })
  ])
  render(<Host />)
  expect(await screen.findByRole('link', { name: 'Building opened' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument()
})

it('links a suggested topic only when accepted, then shows what to read first', async () => {
  const plain = story('Cyclone plan', { suggested_topics: [topic] })
  routes['GET /current-affairs/daily'] = digest([plain])
  routes['PUT /current-affairs/related/link'] = {}
  render(<Host />)
  fireEvent.click(await screen.findByText('Details · 1 suggested topic'))
  const accept = screen.getByRole('button', { name: /Accept topic Disaster management/ })
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'PUT')).toBe(false)
  routes['GET /current-affairs/daily'] = digest(
    [
      story('Cyclone plan', {
        linked_topics: [topic],
        read_first: [
          {
            node_id: 'env',
            title: 'Disaster management',
            verified_sessions: 0,
            percent: null,
            book: { document_id: 4, title: 'Geo Reader', page: 12 }
          }
        ]
      })
    ],
    {
      weak_topics: [
        {
          node_id: 'env',
          title: 'Disaster management',
          headlines: 2,
          verified_sessions: 0,
          percent: null
        }
      ],
      unlinked_relevant: 1
    }
  )
  fireEvent.click(accept)
  expect(await screen.findByText(/Read this static topic first/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Open Geo Reader, page 12' })).toBeVisible()
  expect(screen.getByText('This week: 1 news topic with weak static reading')).toBeVisible()
  expect(api).toHaveBeenCalledWith('PUT', '/current-affairs/related/link', {
    source_id: 'bureau',
    url: plain.url,
    kind: 'node',
    target_id: 'env',
    confirm: true
  })
})

it('marks AI work as generated and keeps the rules when AI is off', async () => {
  const before = story('Cyclone plan', { publisher_summary: 'The plan covers 13 states.' })
  routes['GET /current-affairs/daily'] = digest([before])
  routes['POST /current-affairs/daily/improve'] = digest([before], {
    notice: 'Study AI is switched off in Settings.'
  })
  render(<Host />)
  fireEvent.click(await screen.findByRole('button', { name: 'Improve with AI' }))
  expect(await screen.findByText('Study AI is switched off in Settings.')).toBeVisible()
  expect(screen.getByText('Publisher summary: The plan covers 13 states.')).toBeInTheDocument()

  routes['POST /current-affairs/daily/improve'] = digest(
    [
      story('Cyclone plan', {
        relevance: 4,
        relevance_by: 'ai',
        publisher_summary: 'The plan covers 13 states.',
        generated_summary: [{ text: 'Plan for 13 states.', quote: 'covers 13 states' }],
        snapshot: {
          topic: 'Environment',
          lines: [{ text: 'Plan for 13 states.', quote: 'covers 13 states' }],
          lines_by: 'ai',
          keywords: [{ text: '13 states', kind: 'figure' }]
        }
      })
    ],
    { ai_pending: 0 }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Improve with AI' }))
  expect(await screen.findByText(/^Lines generated by AI/)).toBeVisible()
  fireEvent.click(screen.getByText('Evidence for line 1'))
  expect(screen.getByText('“covers 13 states”')).toBeVisible()
  expect(screen.getByText(/Relevance 4 of 4 by AI \(rules: 3\)/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Improved with AI' })).toBeDisabled()
})

it('discloses each exact saved quote with the lead publisher, even if another headline is identical', async () => {
  const first = 'The notice covers 13 districts.'
  const repeated = 'Village radio relayed the warning.'
  const lead = story('Cyclone plan', {
    publisher_summary: `${first} ${repeated} ${repeated}`,
    snapshot: {
      topic: 'Environment',
      lines: [
        { text: 'The notice covers 13 districts.', quote: first },
        { text: 'Radio relayed the warning.', quote: repeated }
      ],
      lines_by: 'ai',
      keywords: []
    }
  })
  lead.sources.push({
    ...lead.sources[0]!,
    source_id: 'gazette',
    source_name: 'Fictional Gazette',
    url: 'https://gazette.example/cyclone'
  })
  routes['GET /current-affairs/daily'] = digest([lead])
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <Host />
    </LocaleProvider>
  )
  const rendered = render(view('en'))
  const firstControl = await screen.findByText('Evidence for line 1')
  const secondControl = screen.getByText('Evidence for line 2')
  const firstEvidence = within(firstControl.closest('details')!)
  const secondEvidence = within(secondControl.closest('details')!)
  expect(firstEvidence.getByText(`“${first}”`)).not.toBeVisible()
  fireEvent.click(firstControl)
  expect(firstEvidence.getByText(`“${first}”`)).toBeVisible()
  expect(firstEvidence.getByText('Saved feed summary · Fictional Bureau')).toBeVisible()
  expect(firstEvidence.getByRole('link', { name: 'Open source page' })).toHaveAttribute(
    'href',
    lead.url
  )
  expect(firstEvidence.queryByText(/Fictional Gazette/)).not.toBeInTheDocument()
  expect(firstEvidence.getByText('The linked page was not checked.')).toBeVisible()
  expect(secondEvidence.getByText(`“${repeated}”`)).not.toBeVisible()
  fireEvent.click(secondControl)
  expect(secondEvidence.getByText(`“${repeated}”`)).toBeVisible()
  expect(
    secondEvidence.getByText('This quote appears more than once in the saved text.')
  ).toBeVisible()
  expect(secondEvidence.getByRole('link', { name: 'Open source page' })).toHaveAttribute(
    'href',
    lead.url
  )
  rendered.rerender(view('hi'))
  expect(screen.getByText('पंक्ति 1 का स्रोत')).toBeVisible()
  expect(firstEvidence.getByRole('link', { name: 'स्रोत पेज खोलें' })).toHaveAttribute(
    'href',
    lead.url
  )
  expect(firstEvidence.getByText(`“${first}”`)).toBeVisible()
  rendered.rerender(view('en'))
  expect(screen.getByText('Evidence for line 1')).toBeVisible()
  expect(vi.mocked(api).mock.calls.every(([method]) => method === 'GET')).toBe(true)
})

it('does not pin a stale quote or infer a source from a non-lead merged headline', async () => {
  const quote = 'The notice covers 13 districts.'
  const snapshot = {
    topic: 'Environment' as const,
    lines: [{ text: 'A plan for 13 districts.', quote }],
    lines_by: 'ai' as const,
    keywords: []
  }
  const stale = story('Stale quote', {
    publisher_summary: 'The amended notice covers 14 districts.',
    snapshot
  })
  const missing = story('Lead mismatch', { publisher_summary: quote, snapshot })
  missing.sources.unshift({
    ...missing.sources[0]!,
    source_id: 'gazette',
    url: 'https://gazette.example/cyclone'
  })
  routes['GET /current-affairs/daily'] = digest([stale, missing])
  render(<Host />)
  const notices = await screen.findAllByText('Evidence unavailable for line 1.')
  expect(notices).toHaveLength(2)
  expect(notices.every((notice) => !notice.closest('details'))).toBe(true)
  expect(screen.queryByText(`“${quote}”`)).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Open source page' })).not.toBeInTheDocument()
})

it('runs the quiz and shows the exact source only after submitting', async () => {
  routes['GET /current-affairs/daily'] = digest([story('Cyclone plan')])
  const open: Quiz = {
    day: DAY,
    quiz_id: 'a'.repeat(32),
    status: 'open',
    questions: [
      {
        stem: 'Fill in the blank: The plan covers _____ states.',
        options: ['12', '13', '14', '15'],
        by: 'ai',
        kind: 'cloze',
        origin: 'prior_week'
      }
    ],
    results: [],
    correct: null,
    notice: null
  }
  routes['POST /current-affairs/daily/quiz'] = open
  routes['POST /current-affairs/daily/quiz/answers'] = {
    ...open,
    status: 'done',
    correct: 1,
    results: [
      {
        choice: 1,
        answer_index: 1,
        correct: true,
        source_quote: 'The plan covers 13 states.',
        title: 'Cyclone plan',
        url: 'https://bureau.example/1'
      }
    ]
  }
  render(<Host />)
  const start = await screen.findByRole('button', { name: 'Start quiz' })
  await waitFor(() => expect(start).toBeEnabled())
  fireEvent.click(start)
  const quiz = screen.getByRole('region', { name: 'Daily quiz' })
  const option = await within(quiz).findByRole('radio', { name: '13' })
  expect(within(quiz).getByRole('button', { name: 'Submit 0 of 1' })).toBeDisabled()
  expect(within(quiz).queryByText('The plan covers 13 states.')).not.toBeInTheDocument()
  fireEvent.click(option)
  fireEvent.click(within(quiz).getByRole('button', { name: 'Submit 1 of 1' }))
  expect(await within(quiz).findByText('Practice score: 1 of 1')).toBeVisible()
  expect(within(quiz).getByText('The plan covers 13 states.')).toBeVisible()
  expect(within(quiz).getByText('13 (your choice) (in the source)')).toBeVisible()
  expect(within(quiz).getByText(/Fill in the blank · Top-up from the previous week/)).toBeVisible()
  expect(within(quiz).getByText(/AI-generated choices are not\s+verified/)).toBeVisible()
  expect(api).toHaveBeenCalledWith('POST', '/current-affairs/daily/quiz', {
    day: DAY,
    use_ai: false,
    replace: false
  })
  expect(api).toHaveBeenCalledWith('POST', '/current-affairs/daily/quiz/answers', {
    day: DAY,
    quiz_id: open.quiz_id,
    choices: [1]
  })
})

it('offers a retry when the digest cannot load', async () => {
  routes['GET /current-affairs/daily'] = new ApiError(503, { detail: 'Local engine is starting.' })
  render(<Host />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Local engine is starting.')
  routes['GET /current-affairs/daily'] = digest([], { day: null })
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Nothing to sort for this day yet.')).toBeVisible()
})

it('groups small cards under newspaper topics and marks only words of the text', async () => {
  const card = (
    topic: Story['snapshot']['topic'],
    more: Partial<Story['snapshot']> = {}
  ): Partial<Story> => ({
    snapshot: { topic, lines: [], lines_by: 'text' as const, keywords: [], ...more }
  })
  routes['GET /current-affairs/daily'] = digest(
    [
      story('Building opened', card('Other')),
      story('RBI holds repo rate', {
        publisher_summary: 'The RBI held it at 6.5% in 2026.',
        ...card('Economy', {
          lines: [
            { text: 'The RBI held it at 6.5% in 2026.', quote: 'The RBI held it at 6.5% in 2026.' }
          ],
          keywords: [
            { text: 'RBI', kind: 'body' },
            { text: '6.5%', kind: 'figure' },
            { text: 'rate', kind: 'term' },
            { text: 'hel', kind: 'term' },
            { text: 'Not in the text', kind: 'name' }
          ]
        })
      })
    ],
    { topics: ['Economy', 'Security', 'Other'] }
  )
  const { container } = render(<Host />)
  const economy = await screen.findByRole('region', { name: 'Economy' })
  expect(within(economy).getByRole('link', { name: 'RBI holds repo rate' })).toBeVisible()
  expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
    'RBI',
    'rate',
    'RBI',
    '6.5%'
  ])
  expect(economy).toHaveTextContent('The RBI held it at 6.5% in 2026.')
  expect(screen.queryByRole('region', { name: 'Security' })).not.toBeInTheDocument()
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
  ).toEqual(['Economy (1)', 'Other (1)', 'Daily quiz'])
})

it('makes a snapshot of a pasted article, asks AI only when ticked, and removes it', async () => {
  const own: Digest['pasted'] = [
    {
      id: 'abc',
      url: 'https://www.thehindu.com/a',
      title: 'River board to dig wells',
      source_name: 'The Hindu',
      saved_at: `${DAY}T06:00:00+00:00`,
      snapshot: {
        topic: 'Environment',
        lines: [{ text: 'It will dig 14 wells.', quote: 'It will dig 14 wells.' }],
        lines_by: 'text',
        keywords: [{ text: '14', kind: 'figure' }]
      }
    }
  ]
  routes['GET /current-affairs/daily'] = digest([])
  routes['POST /current-affairs/daily/pasted'] = new ApiError(422, { detail: 'Add the headline.' })
  render(<Host />)
  fireEvent.click(await screen.findByText('Paste an article you are reading'))
  const change = (label: string | RegExp, value: string): void => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  change('Article link', 'https://www.thehindu.com/a')
  change('Article text', 'River board to dig wells')
  const submit = screen.getByRole('button', { name: 'Make snapshot' })
  fireEvent.click(submit)
  expect(await screen.findByRole('alert')).toHaveTextContent('Add the headline.')
  expect(screen.getByLabelText('Article text')).toHaveValue('River board to dig wells')
  expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/daily/pasted', {
    day: DAY,
    url: 'https://www.thehindu.com/a',
    title: '',
    text: 'River board to dig wells',
    use_ai: false
  })

  routes['POST /current-affairs/daily/pasted'] = digest([], {
    pasted: own,
    notice: 'Study AI is switched off in Settings.'
  })
  fireEvent.click(screen.getByLabelText(/Let study AI write the lines/))
  fireEvent.click(submit)
  const environment = await screen.findByRole('region', { name: 'Environment' })
  expect(within(environment).getByText('The Hindu · Pasted by you')).toBeVisible()
  const disclosure = within(environment).getByText('Evidence for line 1')
  fireEvent.click(disclosure)
  const evidence = within(disclosure.closest('details')!)
  expect(evidence.getByText('“It will dig 14 wells.”')).toBeVisible()
  expect(evidence.getByText('Saved from text you pasted · The Hindu')).toBeVisible()
  expect(evidence.getByText('The linked page was not checked.')).toBeVisible()
  expect(evidence.getByRole('link', { name: 'Open provided link' })).toHaveAttribute(
    'href',
    own[0]!.url
  )
  expect(screen.getByText(/article text was not kept. Study AI is switched off/)).toBeVisible()
  expect(screen.getByLabelText('Article text')).toHaveValue('')
  expect(vi.mocked(api).mock.calls.at(-1)![2]).toMatchObject({ use_ai: true })

  routes['DELETE /current-affairs/daily/pasted/2026-12-24/abc'] = digest([])
  fireEvent.click(within(environment).getByText('Details'))
  fireEvent.click(screen.getByRole('button', { name: 'Remove snapshot River board to dig wells' }))
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Environment' })).not.toBeInTheDocument()
  )
})
