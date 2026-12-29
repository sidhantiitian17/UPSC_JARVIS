import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { GateView } from './gate-view'

const Q = (id: number, stem: string): object => ({
  id,
  stem,
  options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
  style: 'recall',
  source: 'generated',
  interleaved: false,
  chunk_id: id * 10,
  page: 100 + id,
  ordinal: 0
})
const gate = (over: object = {}): object => ({
  session_id: 3,
  questions: [Q(1, 'First question?'), Q(2, 'Second question?')],
  answered_question_ids: [],
  discarded: 0,
  fallback_used: false,
  short_range: false,
  ...over
})
const KEY: Record<number, number> = { 1: 1, 2: 2, 3: 1, 4: 1 } // correct option index per question

const APPLICATION = {
  session_id: 3,
  state: 'ready',
  target: 1,
  note: null,
  questions: [
    {
      id: 8,
      kind: 'application',
      stem: 'A new case arises?',
      options: ['One', 'Two', 'Three', 'Four'],
      page: 101,
      ordinal: 0,
      answer: null
    }
  ]
}
const RESULT_AFTER_REPORT = {
  session_id: 3,
  total: 11,
  correct: 8,
  retention_pct: 73,
  passed: false,
  skipped: false,
  xp: 0,
  pass_mark: 70,
  score_note: 'reported_answer_still_counts',
  restudy: [],
  nodes: []
}

type Res = { status: number; body: unknown }
function setup(opts: {
  gate?: object | Res
  result?: object
  failFinish?: boolean
  skipResult?: object
  application?: object
  supplements?: object
  reportEffect?: string
}): ReturnType<typeof vi.fn> {
  const api = vi.fn(
    async (req: {
      method: string
      path: string
      body?: Record<string, number | string>
    }): Promise<Res> => {
      if (req.path === '/sessions/3/gate' && req.method === 'POST') {
        const g = opts.gate ?? gate()
        return 'status' in (g as object) ? (g as Res) : { status: 200, body: g }
      }
      if (req.path === '/sessions/3/gate/answer') {
        const qid = Number(req.body?.question_id)
        const chosen = Number(req.body?.chosen_index)
        return {
          status: 200,
          body: {
            question_id: qid,
            correct: chosen === KEY[qid],
            chosen_index: chosen,
            answer_index: KEY[qid],
            explanation: `Because of fact ${qid}.`,
            source_quote: `Quote ${qid} from the book.`,
            chunk_id: qid * 10,
            page: 100 + qid,
            ordinal: 0
          }
        }
      }
      if (req.path === '/sessions/3/gate/finish')
        return {
          status: 200,
          body: {
            evidence_status: 'source_text_checked',
            source_proof_status: 'content_bound',
            ...(opts.result ?? {
              session_id: 3,
              total: 2,
              correct: 2,
              retention_pct: 100,
              passed: true,
              skipped: false,
              xp: 42,
              pass_mark: 70,
              restudy: [],
              nodes: [{ id: 'gs2.polity', title: 'Constitution and Polity' }]
            })
          }
        }
      if (req.path === '/sessions/3/gate/skip')
        return {
          status: 200,
          body: opts.skipResult ?? {
            session_id: 3,
            total: 2,
            correct: 0,
            retention_pct: 0,
            passed: false,
            skipped: true,
            xp: 0,
            pass_mark: 70,
            restudy: [],
            nodes: []
          }
        }
      if (req.path.startsWith('/questions/') && req.path.endsWith('/report'))
        return {
          status: 200,
          body: {
            question_id: 1,
            status: 'reported',
            gate_effect: opts.reportEffect ?? 'practice_only'
          }
        }
      if (req.path === '/sessions/3/gate/supplements' && opts.supplements)
        return { status: 200, body: opts.supplements }
      if (req.path === '/sessions/3/gate/application' && opts.application)
        return { status: 200, body: opts.application }
      return { status: 404, body: null }
    }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const open = (onClose = vi.fn()): ReturnType<typeof vi.fn> => {
  render(<GateView sessionId={3} documentId={7} onClose={onClose} />)
  return onClose
}

describe('GateView', () => {
  it('is a full-window dialog that builds the gate then shows question 1 of N', async () => {
    setup({})
    open()
    expect(screen.getByRole('dialog', { name: /recall gate/i })).toBeInTheDocument()
    expect(await screen.findByText('First question?')).toBeInTheDocument()
    expect(screen.getByText(/question 1 of 2/i)).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(4)
  })

  it('answers with keys: 2 picks the option, B confidence tag submits and reveals the result', async () => {
    const api = setup({})
    open()
    await screen.findByText('First question?')
    await userEvent.keyboard('2')
    expect(screen.getByRole('radio', { name: /beta/i })).toBeChecked()
    await userEvent.keyboard('g')
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          path: '/sessions/3/gate/answer',
          body: expect.objectContaining({ question_id: 1, chosen_index: 1, confidence: 'G' })
        })
      )
    )
    expect(
      await screen.findByText(/correct/i, { selector: '[data-testid="verdict"]' })
    ).toBeInTheDocument()
    expect(screen.getByText(/because of fact 1/i)).toBeInTheDocument()
    expect(screen.getByText(/quote 1 from the book/i)).toBeInTheDocument()
    expect(screen.getByText(/page 101/i)).toBeInTheDocument()
  })

  it('shows the right option when the answer is wrong', async () => {
    setup({})
    open()
    await screen.findByText('First question?')
    await userEvent.keyboard('1')
    await userEvent.keyboard('r')
    const verdict = await screen.findByTestId('verdict')
    expect(verdict).toHaveTextContent(/incorrect/i)
    expect(verdict).toHaveTextContent(/beta/i)
  })

  it('confidence tags can be clicked and always pair colour with a letter', async () => {
    setup({})
    open()
    await screen.findByText('First question?')
    await userEvent.click(screen.getByRole('radio', { name: /beta/i }))
    const group = screen.getByRole('group', { name: /how sure are you/i })
    expect(within(group).getByRole('button', { name: /green/i })).toHaveTextContent('G')
    expect(within(group).getByRole('button', { name: /amber/i })).toHaveTextContent('A')
    expect(within(group).getByRole('button', { name: /red/i })).toHaveTextContent('R')
    await userEvent.click(within(group).getByRole('button', { name: /amber/i }))
    expect(await screen.findByTestId('verdict')).toBeInTheDocument()
  })

  it('walks through all questions and shows a passing result without any "predicted marks" claim', async () => {
    const api = setup({})
    open()
    await screen.findByText('First question?')
    expect(
      screen.queryByRole('button', { name: /preview session flashcards/i })
    ).not.toBeInTheDocument()
    await userEvent.keyboard('2g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByText('Second question?')
    expect(screen.getByText(/question 2 of 2/i)).toBeInTheDocument()
    await userEvent.keyboard('3g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    const result = await screen.findByRole('region', { name: /gate result/i })
    expect(within(result).getByText(/100%/)).toBeInTheDocument()
    expect(within(result).getByText(/passed/i)).toBeInTheDocument()
    expect(within(result).getByText(/\+42 xp/i)).toBeInTheDocument()
    expect(within(result).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(
      within(result).getByRole('button', { name: /preview session flashcards/i })
    ).toBeInTheDocument()
    expect(api.mock.calls.some(([request]) => request.path.includes('/flashcards'))).toBe(false)
    expect(document.body.textContent?.toLowerCase()).not.toContain('predicted')
  })

  it('a failed gate gives restudy advice and says coverage did not increase', async () => {
    setup({
      result: {
        session_id: 3,
        total: 2,
        correct: 0,
        retention_pct: 0,
        passed: false,
        skipped: false,
        xp: 0,
        pass_mark: 70,
        restudy: [
          {
            chunk_id: 10,
            document_id: 7,
            book: 'Laxmikanth',
            page: 141,
            ordinal: 1,
            quote: 'The Speaker presides.'
          }
        ],
        nodes: []
      }
    })
    const onClose = open()
    await screen.findByText('First question?')
    await userEvent.keyboard('1a')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByText('Second question?')
    await userEvent.keyboard('1a')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    const result = await screen.findByRole('region', { name: /gate result/i })
    expect(within(result).getByText(/not passed/i)).toBeInTheDocument()
    expect(within(result).getByText(/coverage did not increase/i)).toBeInTheDocument()
    expect(within(result).getByText(/Laxmikanth/)).toBeInTheDocument()
    expect(within(result).getByText(/page 141/i)).toBeInTheDocument()
    expect(within(result).getByText(/paragraph 2/i)).toBeInTheDocument()
    await userEvent.click(within(result).getByRole('button', { name: /review page 141/i }))
    expect(onClose).toHaveBeenCalledWith({ openPage: { documentId: 7, page: 141 } })
  })

  it('resumes at the first unanswered question without replaying saved attempts', async () => {
    const api = setup({
      gate: gate({
        questions: [Q(1, 'First question?'), Q(2, 'Second question?'), Q(3, 'Third question?')],
        answered_question_ids: [1, 3]
      })
    })
    open()
    await screen.findByText('Second question?')
    expect(screen.queryByText('First question?')).not.toBeInTheDocument()
    expect(screen.getByText(/2 previously submitted answers stay saved/i)).toBeInTheDocument()
    expect(screen.getByText(/question 3 of 3/i)).toBeInTheDocument()
    await userEvent.keyboard('1a')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('region', { name: /gate result/i })
    const submissions = api.mock.calls.filter(([req]) => req.path.endsWith('/answer'))
    expect(submissions).toHaveLength(1)
    expect(submissions[0][0].body).toEqual(expect.objectContaining({ question_id: 2 }))
  })

  it('shows an explicit scoring action when all saved answers survived restart', async () => {
    const api = setup({ gate: gate({ answered_question_ids: [1, 2] }) })
    open()
    const score = await screen.findByRole('button', { name: /score saved answers/i })
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/sessions/3/gate/finish' })
    )
    act(() => {
      fireEvent.click(score)
      fireEvent.click(score)
    })
    await screen.findByRole('region', { name: /gate result/i })
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/finish'))).toHaveLength(1)
    expect(api.mock.calls.filter(([req]) => req.path.endsWith('/answer'))).toHaveLength(0)
  })

  it('keeps saved answers as practice after the original question set changes', async () => {
    const api = setup({ gate: gate({ answered_question_ids: [1] }) })
    open()
    await screen.findByText('Second question?')
    await userEvent.click(screen.getByRole('button', { name: /report bad question/i }))
    expect(
      await screen.findByRole('button', { name: /finish saved practice/i })
    ).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ path: '/questions/2/report' }))
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/sessions/3/gate/finish' })
    )
  })

  it('reporting a bad question removes it from the gate', async () => {
    const api = setup({})
    open()
    await screen.findByText('First question?')
    await userEvent.click(screen.getByRole('button', { name: /report bad question/i }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/questions/1/report',
      body: { reason: '' }
    })
    expect(await screen.findByText('Second question?')).toBeInTheDocument()
    expect(screen.getByText(/question 1 of 1/i)).toBeInTheDocument()
  })

  it('keeps the gate scored after one report and says so', async () => {
    setup({ reportEffect: 'rescored', result: RESULT_AFTER_REPORT })
    open()
    await screen.findByText('First question?')
    await userEvent.click(screen.getByRole('button', { name: /report bad question/i }))
    expect(await screen.findByText(/the rest is still scored/i)).toBeInTheDocument()
    await userEvent.keyboard('3g')
    await userEvent.click(await screen.findByRole('button', { name: /see result/i }))
    expect(await screen.findByText(/answered wrong before the report/i)).toBeInTheDocument()
  })

  it('says how each part counts and offers application practice before the score', async () => {
    const api = setup({
      gate: gate({ mix: { scored: 2, due_target: 3, application_target: 1 } }),
      application: APPLICATION
    })
    open()
    await screen.findByText('First question?')
    const mix = screen.getByRole('list', { name: /how this check counts/i })
    expect(mix).toHaveTextContent(/2 questions from the pages you just read: scored/i)
    expect(mix).toHaveTextContent(
      /up to 3 due cards interleaved between scored questions: optional/i
    )
    expect(mix).toHaveTextContent(/1 application question at the end: practice, not scored/i)
    await userEvent.keyboard('2g')
    await userEvent.click(await screen.findByRole('button', { name: /next question/i }))
    await userEvent.keyboard('3g')
    await userEvent.click(await screen.findByRole('button', { name: /see result/i }))
    expect(await screen.findByText('A new case arises?')).toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/sessions/3/gate/finish' })
    )
    await userEvent.click(screen.getByRole('button', { name: /see scored result/i }))
    expect(await screen.findByText('100%')).toBeInTheDocument()
    expect(screen.queryByText('A new case arises?')).not.toBeInTheDocument()
  })

  it('scores without waiting while application questions are still being prepared', async () => {
    setup({
      gate: gate({
        answered_question_ids: [1],
        mix: { scored: 2, due_target: 3, application_target: 1 }
      }),
      application: { ...APPLICATION, state: 'preparing', questions: [] }
    })
    open()
    await screen.findByText('Second question?')
    await userEvent.keyboard('3g')
    await userEvent.click(await screen.findByRole('button', { name: /see result/i }))
    expect(await screen.findByText('100%')).toBeInTheDocument()
  })

  it('emergency skip asks for confirmation and states the cost', async () => {
    const api = setup({})
    open()
    await screen.findByText('First question?')
    await userEvent.click(screen.getByRole('button', { name: /emergency skip/i }))
    const confirm = await screen.findByRole('alertdialog')
    expect(confirm).toHaveTextContent(/no coverage/i)
    expect(confirm).toHaveTextContent(/double/i)
    await userEvent.click(within(confirm).getByRole('button', { name: /skip anyway/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(expect.objectContaining({ path: '/sessions/3/gate/skip' }))
    )
    expect(await screen.findByText(/gate skipped/i)).toBeInTheDocument()
  })

  it('tells the owner when the quiz was built offline', async () => {
    setup({ gate: gate({ fallback_used: true }) })
    open()
    expect(await screen.findByText(/built offline/i)).toBeInTheDocument()
    expect(screen.getByText(/without sending study text to online providers/i)).toBeInTheDocument()
  })

  it('shows a friendly error with a way out when the gate cannot be built', async () => {
    setup({
      gate: {
        status: 422,
        body: { detail: 'This range has no readable text to build questions from.' }
      }
    })
    const onClose = open()
    expect(await screen.findByRole('alert')).toHaveTextContent(/no readable text/i)
    await userEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('lets the owner leave without penalty when the gate could not be built', async () => {
    const api = setup({
      gate: { status: 422, body: { detail: 'Jarvis could not build questions from this range.' } }
    })
    const onClose = open()
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: /skip this gate/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/sessions/3/gate/skip',
        body: { penalty: false }
      })
    )
    await userEvent.click(await screen.findByRole('button', { name: /^close$/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('tells the pet about a pass, with the retention', async () => {
    setup({})
    const pet = vi.fn(async () => true)
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = { event: pet }
    open()
    await screen.findByText('First question?')
    await userEvent.keyboard('2g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByText('Second question?')
    await userEvent.keyboard('3g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('region', { name: /gate result/i })
    expect(pet).toHaveBeenCalledWith('gate_pass', { retentionPct: 100 })
  })

  it('tells the pet when the gate was not passed', async () => {
    setup({
      result: {
        session_id: 3,
        total: 2,
        correct: 0,
        retention_pct: 0,
        passed: false,
        skipped: false,
        xp: 0,
        pass_mark: 70,
        restudy: [],
        nodes: []
      }
    })
    const pet = vi.fn(async () => true)
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = { event: pet }
    open()
    await screen.findByText('First question?')
    await userEvent.keyboard('1a')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByText('Second question?')
    await userEvent.keyboard('1a')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('region', { name: /gate result/i })
    expect(pet).toHaveBeenCalledWith('gate_not_passed', { retentionPct: 0 })
  })

  it('tells the pet about a level-up when the level rose during the gate', async () => {
    const api = setup({})
    const levels = [2, 3]
    const base = (
      window as unknown as { jarvis: { api: (r: { path: string }) => Promise<unknown> } }
    ).jarvis.api
    ;(window as unknown as { jarvis: { api: unknown; pet: unknown } }).jarvis.api = vi.fn(
      async (req: { path: string; method: string; body?: unknown }) =>
        req.path === '/gamification/progress'
          ? { status: 200, body: { level: levels.shift() ?? 3 } }
          : (api as unknown as (r: unknown) => Promise<unknown>)(req)
    )
    void base
    const pet = vi.fn(async () => true)
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = { event: pet }
    open()
    await screen.findByText('First question?')
    await userEvent.keyboard('2g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByText('Second question?')
    await userEvent.keyboard('3g')
    await screen.findByTestId('verdict')
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('region', { name: /gate result/i })
    await waitFor(() => expect(pet).toHaveBeenCalledWith('level_up', { level: 3 }))
  })
})

describe('source-text evidence labels', () => {
  it('archives legacy answers as practice without grading any additional question', async () => {
    const api = setup({
      gate: gate({
        questions: [Q(1, 'Saved unchecked question')],
        answered_question_ids: [1],
        practice_only_reason: 'legacy_saved_attempts'
      }),
      result: {
        evidence_status: 'practice_legacy',
        total: 1,
        correct: 0,
        retention_pct: 0,
        passed: false,
        xp: 0,
        restudy: [],
        nodes: [],
        pass_mark: 70
      }
    })
    open()
    await userEvent.click(await screen.findByRole('button', { name: /finish saved practice/i }))
    expect(await screen.findByRole('heading', { name: /saved practice/i })).toBeInTheDocument()
    expect(screen.getByText(/no new xp, coverage or review cards/i)).toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/sessions/3/gate/answer' })
    )
  })

  it('labels a short source-text set clearly even when all answers are correct', async () => {
    setup({
      gate: gate({ questions: [Q(1, 'First question?')], short_range: true }),
      result: {
        evidence_status: 'practice_short',
        total: 1,
        correct: 1,
        retention_pct: 100,
        passed: false,
        xp: 0,
        restudy: [],
        nodes: [],
        pass_mark: 70
      }
    })
    open()
    expect(await screen.findByText(/fewer than 10 source-checked questions/i)).toBeInTheDocument()
    await userEvent.keyboard('2g')
    await userEvent.click(await screen.findByRole('button', { name: /see result/i }))
    expect(await screen.findByRole('heading', { name: /practice only/i })).toBeInTheDocument()
    expect(screen.queryByText(/pass mark/i)).not.toBeInTheDocument()
  })
})

it('preserves recorded source-checked XP on older receipts without announcing a new award', async () => {
  setup({
    gate: gate({ answered_question_ids: [1, 2] }),
    result: {
      evidence_status: 'source_text_checked',
      source_proof_status: 'prior_source_check',
      total: 2,
      correct: 2,
      retention_pct: 100,
      passed: true,
      xp: 35,
      nodes: [],
      restudy: [],
      pass_mark: 70
    }
  })
  open()
  await userEvent.click(await screen.findByRole('button', { name: /score saved answers/i }))
  expect(await screen.findByRole('heading', { name: /historical result/i })).toBeInTheDocument()
  expect(screen.getByText(/before full question fingerprints/i)).toBeInTheDocument()
  expect(screen.getByText(/35 previously recorded xp/i)).toBeInTheDocument()
  expect(screen.queryByText(/xp for source-text recall/i)).not.toBeInTheDocument()
})

it('ignores global, modified, repeating and composing shortcuts but retains ordinary local shortcuts', async () => {
  const api = setup({})
  open()
  const dialog = await screen.findByRole('dialog', { name: /recall gate/i })
  await screen.findByText('First question?')
  fireEvent.keyDown(document.body, { key: '2' })
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(dialog, { key: '2', ...flags })
  }
  expect(screen.queryByRole('group', { name: 'How sure are you?' })).not.toBeInTheDocument()
  fireEvent.keyDown(dialog, { key: '2' })
  expect(screen.getByRole('group', { name: 'How sure are you?' })).toBeVisible()
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(dialog, { key: 'g', ...flags })
  }
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/answer'))).toHaveLength(0)
  fireEvent.keyDown(dialog, { key: 'g' })
  await screen.findByTestId('verdict')
  for (const flags of [
    { ctrlKey: true },
    { altKey: true },
    { repeat: true },
    { isComposing: true }
  ]) {
    fireEvent.keyDown(dialog, { key: 'Enter', ...flags })
  }
  expect(screen.getByText('First question?')).toBeVisible()
  const next = screen.getByRole('button', { name: /next question/i })
  next.focus()
  await userEvent.keyboard('{Enter}')
  expect(await screen.findByText('Second question?')).toBeVisible()
})

it('isolates the nested skip confirmation and keeps the underlying gate inert until dismissed', async () => {
  const api = setup({})
  open()
  const dialog = await screen.findByRole('dialog', { name: /recall gate/i })
  await screen.findByText('First question?')
  const backgroundOption = screen.getAllByRole('radio')[0]
  await userEvent.click(screen.getByRole('button', { name: 'Emergency skip' }))
  const confirmation = screen.getByRole('alertdialog', { name: 'Confirm emergency skip' })
  expect(confirmation).toHaveClass('study-confirm-overlay')
  expect(confirmation.querySelector('.study-confirm-content')).toContainElement(
    screen.getByRole('button', { name: 'Keep going' })
  )
  expect(confirmation).toHaveFocus()
  expect(backgroundOption.closest('[inert]')).not.toBeNull()
  await userEvent.tab({ shift: true })
  expect(screen.getByRole('button', { name: 'Keep going' })).toHaveFocus()
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'Skip anyway' })).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: 'Keep going' }))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(backgroundOption.closest('[inert]')).toBeNull()
  expect(dialog).toHaveFocus()
  expect(api.mock.calls.filter(([req]) => req.path.endsWith('/skip'))).toHaveLength(0)
})

it('wraps Shift+Tab from the selected radio, the first native Tab stop', async () => {
  setup({})
  open()
  const radio = await screen.findByRole('radio', { name: 'Gamma' })
  await userEvent.click(radio)
  expect(radio).toHaveFocus()
  await userEvent.tab({ shift: true })
  expect(screen.getByRole('button', { name: 'Emergency skip' })).toHaveFocus()
})

it('optional due review controls do not trigger scored-gate keyboard shortcuts', async () => {
  const api = setup({
    gate: gate({
      composition_version: 'current-source-v2',
      mix: { scored: 2, due_target: 2, application_target: 0 }
    }),
    supplements: { scored_count: 2, requested: 2, cards: [] }
  })
  open()
  await screen.findByText('First question?')
  await userEvent.keyboard('2g')
  const supplemental = await screen.findByRole('button', { name: 'Close optional review' })
  supplemental.focus()
  fireEvent.keyDown(supplemental, { key: 'Enter' })
  expect(screen.getByText('First question?')).toBeInTheDocument()
  expect(screen.queryByText('Second question?')).not.toBeInTheDocument()
  expect(
    api.mock.calls.filter(([request]) => request.path === '/sessions/3/gate/answer')
  ).toHaveLength(1)
})

it('says so when the vault note could not be saved after an emergency skip', async () => {
  setup({
    skipResult: {
      session_id: 3,
      total: 2,
      correct: 0,
      retention_pct: 0,
      passed: false,
      skipped: true,
      xp: 0,
      pass_mark: 70,
      restudy: [],
      nodes: [],
      vault_warning: 'Your Obsidian vault note was not saved.'
    }
  })
  open()
  await screen.findByText('First question?')
  await userEvent.click(screen.getByRole('button', { name: /emergency skip/i }))
  const confirm = await screen.findByRole('alertdialog')
  await userEvent.click(within(confirm).getByRole('button', { name: /skip anyway/i }))
  expect(await screen.findByText(/vault note was not saved/i)).toBeInTheDocument()
})

it('interleaves due-review slots between scored questions, presentation only', async () => {
  const api = setup({
    gate: gate({
      composition_version: 'current-source-v2',
      mix: { scored: 2, due_target: 1, application_target: 0 }
    }),
    supplements: { scored_count: 2, requested: 1, cards: [] }
  })
  open()
  await screen.findByText('First question?')
  await userEvent.keyboard('2g')
  await screen.findByRole('button', { name: /next question/i })
  expect(screen.queryByText(/interleaved due review/i)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /next question/i }))
  await userEvent.keyboard('3g')
  expect(await screen.findByText(/interleaved due review · slot 1 of 1/i)).toBeInTheDocument()
  expect(api.mock.calls.filter(([r]) => r.path === '/sessions/3/gate/supplements')).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: /see result/i }))
  expect(await screen.findByText('100%')).toBeInTheDocument()
})

it('offers two distributed slots only after submitted answers, and never writes an optional review automatically', async () => {
  const api = setup({
    gate: gate({
      composition_version: 'current-source-v2',
      mix: { scored: 4, due_target: 2, application_target: 0 },
      questions: [
        Q(1, 'First question?'),
        Q(2, 'Second question?'),
        Q(3, 'Third question?'),
        Q(4, 'Fourth question?')
      ]
    }),
    supplements: { scored_count: 4, requested: 2, cards: [] }
  })
  open()
  const requests = (): unknown[] => api.mock.calls.filter(([r]) => r.path.includes('/supplements'))
  await screen.findByText('First question?')
  expect(requests()).toHaveLength(0)
  await userEvent.keyboard('2g')
  await screen.findByRole('button', { name: /next question/i })
  expect(requests()).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: /next question/i }))
  await userEvent.keyboard('3g')
  await screen.findByText(/interleaved due review · slot 1 of 2/i)
  await userEvent.click(await screen.findByRole('button', { name: 'Close optional review' }))
  await userEvent.click(screen.getByRole('button', { name: /next question/i }))
  await userEvent.keyboard('2g')
  await screen.findByRole('button', { name: /next question/i })
  expect(requests()).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: /next question/i }))
  await userEvent.keyboard('2g')
  await screen.findByText(/interleaved due review · slot 2 of 2/i)
  expect(requests()).toHaveLength(2)
  expect(
    api.mock.calls
      .filter(([r]) => r.path.includes('/supplements'))
      .every(([r]) => r.method === 'GET')
  ).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: /see result/i }))
  expect(await screen.findByText('100%')).toBeInTheDocument()
})

it('does not fetch optional slots when the due target is zero', async () => {
  const api = setup({
    gate: gate({
      composition_version: 'current-source-v2',
      mix: { scored: 2, due_target: 0, application_target: 0 }
    })
  })
  open()
  await screen.findByText('First question?')
  await userEvent.keyboard('2g')
  await userEvent.click(await screen.findByRole('button', { name: /next question/i }))
  await userEvent.keyboard('3g')
  await userEvent.click(await screen.findByRole('button', { name: /see result/i }))
  expect(await screen.findByText('100%')).toBeInTheDocument()
  expect(api.mock.calls.filter(([r]) => r.path.includes('/supplements'))).toHaveLength(0)
})

describe('GateView language switch', () => {
  it('keeps the recall check and the typed step when the language changes', async () => {
    const api = setup({})
    const view = (locale: 'en' | 'hi'): React.JSX.Element => (
      <LocaleProvider locale={locale}>
        <GateView sessionId={3} documentId={1} onClose={vi.fn()} />
      </LocaleProvider>
    )
    const { rerender } = render(view('en'))
    await userEvent.click(await screen.findByRole('radio', { name: /Beta/ }))
    const created = (): number =>
      api.mock.calls.filter(([r]) => r.method === 'POST' && r.path === '/sessions/3/gate').length
    expect(created()).toBe(1)
    rerender(view('hi'))
    await act(async () => {})
    expect(created()).toBe(1)
    expect((screen.getByRole('radio', { name: /Beta/ }) as HTMLInputElement).checked).toBe(true)
  })
})
