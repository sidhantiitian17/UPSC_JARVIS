import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PyqPractice, PyqQuestion, PyqTag } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { BatchTagCard } from './batch-tag-card'
import { PracticePanel } from './practice-panel'
import { TagPanel } from './tag-panel'
import { DrillPanel } from './drill-panel'

vi.mock('../screens/platform-status', () => ({ ReportWrong: () => null }))
vi.mock('./practice-source-panel', () => ({ PracticeSourcePanel: () => null }))
vi.mock('./distractor-notes', () => ({ DistractorNotes: () => null }))
vi.mock('./trap-lab', () => ({ WordingCues: () => null }))

afterEach(() => vi.unstubAllGlobals())
const tag: PyqTag = {
  node_id: 'fixture',
  title: 'Original tag title',
  source: 'llm',
  status: 'suggested'
}
const attempt: PyqPractice = {
  attempt_id: 'local-attempt',
  question_id: 'local-question',
  stem: 'Original stem.',
  options: ['Original A', 'Original B', 'Original C', 'Original D'],
  paper: 'gs-paper-1',
  number: 1,
  year: 2024,
  page: 3,
  source_url: 'https://example.org/paper.pdf',
  source_sha256: 'a'.repeat(64),
  started_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 120000).toISOString(),
  resumed: false
}
it('localizes suggestion controls and counts while keeping source tag title and acceptance explicit', async () => {
  const api = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body:
      path === '/syllabus/tree'
        ? []
        : path === '/pyq/suggest-tags'
          ? { tagged: 20, remaining: 4, already_tagged: 3, skipped_no_text: 2 }
          : [{ ...tag, status: 'accepted' }]
  }))
  vi.stubGlobal('jarvis', { api })
  const q = { id: attempt.question_id, stem: attempt.stem, tags: [tag] } as PyqQuestion
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BatchTagCard />
      <TagPanel q={q} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(screen.getByText(tag.title)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Suggest tags for untagged questions' }))
  expect(await screen.findByText(/Checked 20 questions/)).toBeVisible()
  const count = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByText(tag.title)).toBeVisible()
  expect(screen.getByText(/20 प्रश्नों की जाँच/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(count)
  fireEvent.click(screen.getByRole('button', { name: 'Original tag title स्वीकार करें' }))
  expect(await screen.findByText('स्वीकृत')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({ method: 'PUT', body: { decision: 'accept' } })
  )
  rerender(view('en'))
  expect(screen.getByText('Accepted')).toBeVisible()
})

it('localizes timed practice and its receipt without changing choice, confidence or source', async () => {
  const receipt = {
    attempt_id: attempt.attempt_id,
    choice: 'b',
    correct_choice: 'b',
    outcome: 'correct',
    confidence_pct: 90,
    elapsed_seconds: 1,
    page: attempt.page,
    source_url: attempt.source_url,
    source_sha256: attempt.source_sha256
  }
  const api = vi.fn(async () => ({ status: 200, body: receipt }))
  vi.stubGlobal('jarvis', { api })
  const back = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PracticePanel attempt={attempt} onBack={back} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('radio', { name: 'B. Original B' }))
  fireEvent.change(screen.getByLabelText('Confidence before reveal (optional)'), {
    target: { value: '90' }
  })
  rerender(view('hi'))
  expect(screen.getByRole('radio', { name: 'B. Original B' })).toBeChecked()
  expect(screen.getByText(attempt.stem)).toBeVisible()
  expect(screen.getByText(/https:\/\/example\.org\/paper\.pdf/)).toBeVisible()
  expect(screen.getByLabelText('उत्तर दिखाने से पहले विश्वास (वैकल्पिक)')).toHaveValue('90')
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'अभ्यास का उत्तर दर्ज करें' }))
  expect(await screen.findByText(/इस स्थानीय अभ्यास उत्तर के अनुसार सही/)).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      method: 'POST',
      body: { choice: 'b', confidence_pct: 90 }
    })
  )
  rerender(view('en'))
  expect(screen.getByText(/Correct for this local practice answer\./)).toBeVisible()
  expect(screen.getByText('Recorded confidence: 90%')).toBeVisible()
})

it('localizes a private drill note without changing its draft, timer or save action', async () => {
  const initial = {
    drill_id: 'fixture-drill',
    stage: 'notes' as const,
    stage_until: attempt.expires_at,
    attempt,
    note: null,
    verdict: null
  }
  const note = 'Original private draft.'
  const api = vi.fn(async () => ({
    status: 200,
    body: { ...initial, stage: 'done', note }
  }))
  vi.stubGlobal('jarvis', { api })
  const back = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <DrillPanel initial={initial} onBack={back} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Private drill note' }), {
    target: { value: note }
  })
  rerender(view('hi'))
  expect(screen.getByRole('textbox', { name: 'निजी ड्रिल नोट' })).toHaveValue(note)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'नोट सहेजें और ड्रिल पूरी करें' }))
  expect(await screen.findByText('इस डिवाइस पर सहेजा गया।')).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ method: 'PUT', body: { note } })
  )
  rerender(view('en'))
  expect(screen.getByText('Saved on this device.')).toBeVisible()
  expect(screen.getByText(note)).toBeVisible()
})
