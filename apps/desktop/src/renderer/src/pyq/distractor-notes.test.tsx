import { render, screen, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { DistractorNotes } from './distractor-notes'
afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})
it('opens private reasons only on request, and saves explicit exact-version edits', async () => {
  const initial = {
    revision: 'a'.repeat(64),
    version: 0,
    options: [{ choice: 'a', text: 'Example', note: '' }]
  }
  const api = vi.fn(async () => ({ status: 200, body: initial }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<DistractorNotes attemptId="synthetic" />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open private distractor notes' }))
  fireEvent.change(await screen.findByLabelText('A. Example'), { target: { value: 'My reason' } })
  const save = screen.getByRole('button', { name: 'Save my reasons' })
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByLabelText('These are my own reasons'))
  fireEvent.click(save)
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/practice/synthetic/distractors',
    body: { version: 0, revision: initial.revision, notes: { a: 'My reason' }, confirmed: true }
  })
})

it('shows an AI draft as unverified and not saved, without copying it into my reasons', async () => {
  const initial = {
    revision: 'a'.repeat(64),
    version: 1,
    options: [{ choice: 'a', text: 'Example', note: 'My saved reason' }]
  }
  const draft = {
    revision: initial.revision,
    verified: false,
    saved: false,
    label:
      'Unverified AI draft — not saved. Check it against your book, then write your own reason.',
    model: 'fake-1',
    notice: null,
    options: [{ choice: 'a', text: 'Example', draft: 'AI-only guess' }]
  }
  const api = vi.fn(async (req: { method: string; path: string }) => ({
    status: 200,
    body: req.path.endsWith('/draft') ? draft : initial
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<DistractorNotes attemptId="synthetic" />)
  fireEvent.click(screen.getByRole('button', { name: 'Open private distractor notes' }))
  const box = await screen.findByLabelText('A. Example')
  expect(box).toHaveValue('My saved reason')
  fireEvent.click(screen.getByRole('button', { name: 'Get unverified AI draft' }))
  expect(await screen.findByText(/Unverified AI draft — not saved/)).toBeVisible()
  expect(screen.getByText(/AI-only guess/)).toBeVisible()
  expect(box).toHaveValue('My saved reason')
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/pyq/practice/synthetic/distractors/draft',
    body: { confirmed: true }
  })
})

it('enrols saved reasons in Review only on an explicit click', async () => {
  const initial = {
    revision: 'b'.repeat(64),
    version: 2,
    options: [{ choice: 'c', text: 'Example', note: 'My saved reason' }]
  }
  const api = vi.fn(async (req: { method: string; path: string }) => ({
    status: 200,
    body: req.path.endsWith('/enroll')
      ? { card_id: 7, due: '2026-12-26T00:00:00+00:00', already_enrolled: false }
      : initial
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<DistractorNotes attemptId="synthetic" />)
  fireEvent.click(screen.getByRole('button', { name: 'Open private distractor notes' }))
  await screen.findByLabelText('C. Example')
  fireEvent.click(screen.getByRole('button', { name: 'Add my saved notes to Review' }))
  expect(await screen.findByText(/Added to Review/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/pyq/practice/synthetic/distractors/enroll',
    body: { revision: initial.revision, version: 2, confirmed: true }
  })
})

it('browses and searches saved owner notes', async () => {
  const { DistractorNotesBrowser } = await import('./distractor-notes')
  const entry = {
    question_id: 'PRE-2026-GS1-001',
    revision: 'c'.repeat(64),
    version: 1,
    year: 2026,
    phase: 'prelims',
    paper: 'gs-paper-1',
    number: 1,
    stem: 'Synthetic timed study question.',
    options: [{ choice: 'a', text: 'First choice', note: 'Trap: swaps bodies' }]
  }
  const api = vi.fn(async (req: { method: string; path: string }) => ({
    status: 200,
    body: {
      entries: req.path.includes('q=swaps') ? [entry] : req.path.includes('q=') ? [] : [entry]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<DistractorNotesBrowser onBack={() => undefined} />)
  expect(await screen.findByText(/Trap: swaps bodies/)).toBeVisible()
  fireEvent.change(screen.getByLabelText('Search my distractor notes'), {
    target: { value: 'nothing' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText(/No saved distractor notes match/)).toBeVisible()
})

it('retains private reason and unverified draft EN-HI-EN with no implicit saving or model call', async () => {
  const snapshot = {
    revision: 'a'.repeat(64),
    version: 1,
    options: [{ choice: 'a', text: 'Original option', note: '' }]
  }
  const draft = {
    revision: snapshot.revision,
    verified: false,
    saved: false,
    label:
      'Unverified AI draft — not saved. Check it against your book, then write your own reason.',
    model: 'fixture',
    notice: null,
    options: [{ choice: 'a', text: 'Original option', draft: 'Raw AI draft.' }]
  }
  const api = vi.fn(async (req: { path: string }) => ({
    status: 200,
    body: req.path.endsWith('/draft') ? draft : snapshot
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <DistractorNotes attemptId="synthetic" />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Open private distractor notes' }))
  fireEvent.change(await screen.findByLabelText('A. Original option'), {
    target: { value: 'My exact reason.' }
  })
  rerender(view('hi'))
  expect(screen.getByLabelText('A. Original option')).toHaveValue('My exact reason.')
  expect(screen.getByRole('button', { name: 'मेरे कारण सहेजें' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'असत्यापित AI प्रारूप लें' }))
  expect(await screen.findByText(/Raw AI draft/)).toBeVisible()
  expect(screen.getByLabelText('A. Original option')).toHaveValue('My exact reason.')
  rerender(view('en'))
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByLabelText('These are my own reasons'))
  fireEvent.click(screen.getByRole('button', { name: 'Save my reasons' }))
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/practice/synthetic/distractors',
    body: {
      version: 1,
      revision: snapshot.revision,
      notes: { a: 'My exact reason.' },
      confirmed: true
    }
  })
  expect(await screen.findByText('Private reasons saved.')).toBeVisible()
})
