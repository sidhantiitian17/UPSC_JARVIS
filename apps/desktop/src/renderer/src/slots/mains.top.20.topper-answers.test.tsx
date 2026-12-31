import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, getDocumentFile } from '../api/client'
import TopperAnswers from './mains.top.20.topper-answers'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn(),
  getDocumentFile: vi.fn()
}))
const pages: number[] = []
vi.mock('../reader/pdfjs-engine', () => ({
  pdfjsEngine: {
    open: async () => ({
      numPages: 3,
      destroy: () => undefined,
      getPage: async (n: number) => ({ baseWidth: 600, render: async () => void pages.push(n) })
    })
  }
}))

const check = {
  state: 'matched',
  note: "Matches UPSC's list.",
  official_name: 'Asha Rao',
  source_url: 'https://upsc.gov.in/list.pdf'
}
const summary = {
  id: 'e1',
  name: 'Asha Rao',
  rank: 1,
  year: 2024,
  exam: 'CSE',
  check,
  papers: ['GS1', 'GS4'],
  copies: 3,
  not_served: 1
}
const unmatched = {
  ...summary,
  id: 'e2',
  name: 'Veer Patil',
  rank: 40,
  year: 2015,
  check: { ...check, state: 'no_list', note: 'This app has no UPSC list for 2015.' }
}
const copy = {
  key: 'k1',
  label: 'Asha Rao · AIR 1 · CSE 2024 · GS1 · copy 1',
  url: 'https://copies.example.org/a.pdf',
  host: 'copies.example.org',
  topper: 'Asha Rao',
  rank: 1,
  year: 2024,
  paper: 'GS1',
  source: 'Inst A',
  questions: 20,
  link: 'served',
  checked: null,
  saved: false,
  document_id: null as number | null,
  document_pages: null as number | null
}
const drive = {
  ...copy,
  key: 'k2',
  label: 'Asha Rao · AIR 1 · CSE 2024 · GS4',
  url: 'https://drive.google.com/file/d/x/view',
  host: 'drive.google.com',
  link: 'not_checked'
}
const gone = {
  ...copy,
  key: 'k3',
  label: 'Asha Rao · AIR 1 · CSE 2024 · GS1 · copy 2',
  url: 'https://old.example.org/b.pdf',
  host: 'old.example.org',
  link: 'not_served'
}
const idle = { status: 'idle', step: '', received: 0, total: 0, message: '' }
const status = {
  generated: '2026-12-22',
  links_checked: '2026-12-25',
  toppers: 1998,
  copies: 11157,
  not_served: 2601,
  matched: 1801,
  official_years: [2025, 2024],
  question_search: false,
  update: idle,
  years: [{ value: '2024', count: 348 }],
  papers: [{ value: 'GS1', count: 1399 }],
  subjects: [{ value: 'Sociology', count: 531 }],
  sources: [{ value: "Rau's IAS", count: 2 }]
}

type Reply = (path: string, body: unknown) => unknown
let replies: Record<string, Reply>
const calls = (): string[] => vi.mocked(api).mock.calls.map(([m, p]) => `${m} ${p}`)

beforeEach(() => {
  pages.length = 0
  replies = {
    'GET /topper-answers/status': () => status,
    'GET /topper-answers/toppers?': () => ({ total: 2, copies: 6, items: [summary, unmatched] }),
    'GET /topper-answers/toppers/e1': () => ({ ...summary, items: [copy, gone, drive] }),
    'GET /topper-answers/saved': () => ({ items: [] }),
    'GET /mains/attempts': () => []
  }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path, body) => {
    const asked = `${method} ${path}`
    const key = Object.keys(replies)
      .sort((a, b) => b.length - a.length)
      .find((k) => (k.endsWith('?') ? asked.startsWith(k.slice(0, -1)) : asked === k))
    if (!key) throw new ApiError(404, null)
    return replies[key](path, body) as never
  })
})

async function open(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<TopperAnswers />)
  await user.click(screen.getByRole('button', { name: "Open topper's answers" }))
  await screen.findByText(/11,157 copies/)
  return user
}

describe("Topper's answers", () => {
  it('asks for nothing until it is opened, then says what the copies are and whose they are', async () => {
    render(<TopperAnswers />)
    expect(api).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: "Open topper's answers" }))
    expect(await screen.findByText(/test series copies/i)).toHaveTextContent(
      /not the answer booklets from the UPSC exam/i
    )
    expect(screen.getByRole('link', { name: "Topper's Copy by Hashin" })).toHaveAttribute(
      'href',
      'https://topperscopy.hashin.me'
    )
    expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toBeInTheDocument()
    expect(screen.getByText(/belong to the institutes and toppers/i)).toBeInTheDocument()
  })

  it('lists unmatched toppers like any other, with a small note', async () => {
    await open()
    const rows = await screen.findAllByRole('listitem', { name: /AIR/ })
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Asha Rao, AIR 1, CSE 2024',
      'Veer Patil, AIR 40, CSE 2015'
    ])
    expect(within(rows[1]).getByText('This app has no UPSC list for 2015.')).toHaveClass('text-xs')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sends the filters in a form the app bridge accepts', async () => {
    const user = await open()
    await user.type(screen.getByLabelText('Topper name'), 'asha (r)')
    await user.selectOptions(screen.getByLabelText('Year'), '2024')
    await user.selectOptions(screen.getByLabelText('Paper'), 'GS1')
    await user.selectOptions(screen.getByLabelText('Institute'), "Rau's IAS")
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() =>
      expect(calls().at(-1)).toBe(
        "GET /topper-answers/toppers?name=asha%20(r)&year=2024&paper=GS1&source=Rau's%20IAS&offset=0"
      )
    )
  })

  it('opens a copy at its publisher and is honest about a dead link', async () => {
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Show copies of Asha Rao' }))
    const first = await screen.findByRole('listitem', { name: copy.label })
    expect(within(first).getByRole('link', { name: 'Open at copies.example.org' })).toHaveAttribute(
      'href',
      copy.url
    )
    expect(screen.getByRole('link', { name: 'Official list' })).toBeInTheDocument()
    expect(screen.queryByText(/written|interview/i)).not.toBeInTheDocument()
    const dead = screen.getByRole('listitem', { name: gone.label })
    expect(dead).toHaveTextContent(/no longer serves this file/i)
    expect(dead).toHaveTextContent('25 Dec 2026')
    expect(within(dead).queryByRole('link', { name: /^Open at/ })).not.toBeInTheDocument()
    replies['POST /topper-answers/copies/k2/check'] = () => ({ answer: 'needs_permission' })
    const third = screen.getByRole('listitem', { name: drive.label })
    await user.click(within(third).getByRole('button', { name: /^Check link/ }))
    expect(await within(third).findByText(/asks for a sign-in or permission/i)).toBeInTheDocument()
  })

  it('finds topper answers for a question I practised, with the page', async () => {
    replies['GET /topper-answers/status'] = () => ({ ...status, question_search: true })
    replies['GET /mains/attempts'] = () => [
      { id: 4, prompt: 'Discuss cooperative federalism.', status: 'submitted', marks: 10 }
    ]
    const sent: unknown[] = []
    replies['POST /topper-answers/questions/find'] = (_path, body) => {
      sent.push(body)
      return {
        items: [
          {
            text: 'Discuss cooperative federalism in India.',
            match: 'same',
            total: 2,
            answers: [
              { page: 4, copy },
              { page: 9, copy: drive }
            ]
          }
        ]
      }
    }
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'By question' }))
    await user.selectOptions(await screen.findByLabelText('A question you practised'), '4')
    await user.click(screen.getByRole('button', { name: 'Find topper answers' }))
    expect(sent).toEqual([{ question: 'Discuss cooperative federalism.' }])
    const hit = await screen.findByRole('article', {
      name: /Discuss cooperative federalism in India/
    })
    expect(within(hit).getByText('Same question')).toBeInTheDocument()
    // The copy itself reads inside the app, at the question's page.
    expect(within(hit).getByRole('button', { name: /Read in Jarvis:.*page 4/ })).toBeInTheDocument()
    expect(within(hit).getAllByRole('link', { name: 'at the publisher' })[0]).toHaveAttribute(
      'href',
      copy.url + '#page=4'
    )
    // Drive ignores a page in the address, so only the number is shown.
    expect(within(hit).getByRole('button', { name: /Read in Jarvis:.*page 9/ })).toBeInTheDocument()
    expect(within(hit).getAllByRole('link', { name: 'at the publisher' })[1]).toHaveAttribute(
      'href',
      drive.url
    )
    expect(screen.getByText(/read by software/i)).toBeInTheDocument()
  })

  it('gets the question search only on request and shows its progress', async () => {
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'By question' }))
    expect(screen.queryByRole('button', { name: 'Find topper answers' })).not.toBeInTheDocument()
    replies['POST /topper-answers/update'] = () => ({ ...idle, status: 'running' })
    replies['GET /topper-answers/status'] = () => ({
      ...status,
      update: {
        ...idle,
        status: 'running',
        step: 'Getting the questions',
        received: 5e6,
        total: 1e7
      }
    })
    await user.click(screen.getByRole('button', { name: /Get question search \(about 70 MB\)/ }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('POST', '/topper-answers/update', {
      questions: true
    })
    expect(await screen.findByText(/Getting the questions · 5 of 10 MB/)).toBeInTheDocument()
    replies['POST /topper-answers/update/cancel'] = () => idle
    replies['GET /topper-answers/status'] = () => ({
      ...status,
      update: {
        ...idle,
        status: 'cancelled',
        message: 'Stopped. The index you had is still in use.'
      }
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText(/index you had is still in use/)).toBeInTheDocument()
  })

  it('says that offline is on instead of a general failure', async () => {
    const offline = (): never => {
      throw new ApiError(503, { detail: 'The offline switch is on.' })
    }
    replies['POST /topper-answers/copies/k1/check'] = offline
    replies['POST /topper-answers/update'] = offline
    const user = await open()
    await user.click(await screen.findByRole('button', { name: 'Show copies of Asha Rao' }))
    const row = await screen.findByRole('listitem', { name: copy.label })
    await user.click(within(row).getByRole('button', { name: /^Check link/ }))
    expect(await within(row).findByRole('alert')).toHaveTextContent('The offline switch is on.')
    await user.click(screen.getByRole('button', { name: /^Get the newest index/ }))
    expect(await screen.findAllByText('The offline switch is on.')).toHaveLength(2)
  })

  it('keeps a copy, takes the PDF I downloaded and puts my answer beside it', async () => {
    const saved = { ...copy, saved: true }
    const withPdf = { ...saved, document_id: 12, document_pages: 3 }
    let mine = [saved]
    replies['GET /topper-answers/saved'] = () => ({ items: mine })
    replies['POST /topper-answers/saved/k1/pdf'] = () => {
      mine = [withPdf]
      return withPdf
    }
    replies['GET /mains/attempts'] = () => [
      { id: 4, prompt: 'Discuss federalism.', status: 'submitted', marks: 10 },
      { id: 5, prompt: 'Unfinished one', status: 'draft', marks: 10 }
    ]
    replies['GET /mains/attempts/4'] = () => ({
      id: 4,
      prompt: 'Discuss federalism.',
      status: 'submitted',
      answer: 'My own answer text.',
      word_count: 4
    })
    vi.mocked(getDocumentFile).mockResolvedValue({
      contentType: 'application/pdf',
      base64: 'JVBERg=='
    })
    window.jarvis = { pickPdf: async () => 'C:\\Downloads\\a.pdf' } as never
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'My copies' }))
    await user.click(await screen.findByRole('button', { name: /^Add the PDF I downloaded/ }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('POST', '/topper-answers/saved/k1/pdf', {
      path: 'C:\\Downloads\\a.pdf'
    })
    await user.click(await screen.findByRole('button', { name: /^Compare with my answer/ }))
    const pick = await screen.findByLabelText('Your submitted answer')
    expect(within(pick).queryByText('Unfinished one')).not.toBeInTheDocument()
    await user.selectOptions(pick, '4')
    expect(await screen.findByText('My own answer text.')).toBeInTheDocument()
    await waitFor(() => expect(pages).toEqual([1]))
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(pages).toEqual([1, 2]))
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
    expect(screen.getByText(/no marks are given/i)).toBeInTheDocument()
  })

  it('shows the reason when a file is refused', async () => {
    replies['GET /topper-answers/saved'] = () => ({ items: [{ ...copy, saved: true }] })
    replies['POST /topper-answers/saved/k1/pdf'] = () => {
      throw new ApiError(422, { detail: 'That is not a PDF.' })
    }
    window.jarvis = { pickPdf: async () => '/tmp/a.pdf' } as never
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'My copies' }))
    await user.click(await screen.findByRole('button', { name: /^Add the PDF I downloaded/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That is not a PDF.')
  })
})
