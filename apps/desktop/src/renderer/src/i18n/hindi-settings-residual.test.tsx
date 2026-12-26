import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { CoachReminderCard } from '../screens/coach-reminder-card'
import { LocalDocumentInboxCard } from '../screens/local-document-inbox-card'
import { NotebookLmHandoffCard } from '../screens/notebooklm-handoff-card'
import { PlatformStatus, ReportWrong } from '../screens/platform-status'
import { QuoteBankCard } from '../settings/quote-bank-card'
import { TelegramNudgesCard } from '../settings/telegram-nudges-card'
import { WellbeingCard } from '../settings/wellbeing-card'
import type { Locale } from './catalogue'
import { LocaleProvider } from './locale-context'

vi.mock('../api/client', () => ({ api: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(api).mockReset()
})

function renderLocalized(children: React.ReactNode): (locale: Locale) => void {
  const root = (locale: Locale): React.JSX.Element => (
    <LocaleProvider locale={locale}>{children}</LocaleProvider>
  )
  const { rerender } = render(root('en'))
  return (locale) => rerender(root(locale))
}

it('translates platform chrome and report feedback, without changing rows, links or identity', async () => {
  vi.mocked(api).mockResolvedValue({
    usage: [
      { day: '2026-12-26', provider: 'ollama', task: 'raw_task', calls: 3, tokens: 9, hits: 1 }
    ],
    reports: [],
    limits: {},
    versions: { Ollama: '0.1.2' },
    today: { ollama: 3 }
  })
  const select = renderLocalized(
    <>
      <PlatformStatus />
      <ReportWrong kind="card" target="7" />
    </>
  )
  await act(async () => {})
  expect(screen.getByText('3 / unlimited calls')).toBeInTheDocument()
  select('hi')
  expect(screen.getByRole('heading', { name: 'प्लेटफ़ॉर्म की स्थिति' })).toBeVisible()
  expect(screen.getByText('3 / असीमित कॉल')).toBeVisible()
  expect(screen.getByText('raw_task')).toBeVisible()
  expect(screen.getByText('0.1.2')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Ollama का नया संस्करण' })).toHaveAttribute(
    'href',
    'https://github.com/ollama/ollama/releases'
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'गलती की रिपोर्ट करें' }))
  })
  expect(screen.getByText('रिपोर्ट दर्ज हुई · सुधार तक रुका है')).toBeVisible()
  expect(api).toHaveBeenCalledWith('POST', '/platform/reports', { kind: 'card', target: '7' })
  select('en')
  expect(screen.getByRole('heading', { name: 'Platform status' })).toBeVisible()
  expect(screen.getByText('Reported · paused until fixed')).toBeVisible()
  expect(vi.mocked(api).mock.calls.filter(([method]) => method === 'GET')).toHaveLength(1)
})

it('translates an active reminder and its receipt, without changing native arguments', async () => {
  let active = false
  const start = vi.fn(async () => {
    active = true
    return true
  })
  vi.stubGlobal('jarvis', {
    coachReminder: {
      status: vi.fn(async () => ({ available: true, active, time: active ? '19:00' : null })),
      start
    }
  })
  const select = renderLocalized(<CoachReminderCard />)
  expect(await screen.findByText('Off')).toBeVisible()
  select('hi')
  const button = screen.getByRole('button', { name: 'स्थानीय रिमाइंडर शुरू करें' })
  expect(start).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(await screen.findByText('सक्रिय · 19:00 IST')).toBeVisible()
  expect(screen.getByText('स्थानीय रिमाइंडर शुरू हुआ।')).toBeVisible()
  expect(start).toHaveBeenCalledExactlyOnceWith('19:00')
  select('en')
  expect(screen.getByText('Local reminder started.')).toBeVisible()
  expect(screen.getByText('Active · 19:00 IST')).toBeVisible()
})

it('keeps inbox consent, preview and filename intact across locale changes', async () => {
  const preview = vi.fn().mockResolvedValue({
    status: 'ok',
    documents: [{ name: 'Notes-original.pdf', bytes: 2048 }],
    duplicateCount: 1,
    limited: true
  })
  const stop = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('jarvis', { previewLocalDocumentInbox: preview, stopLocalDocumentInbox: stop })
  const select = renderLocalized(<LocalDocumentInboxCard />)
  expect(screen.getByRole('button', { name: 'Choose folder and start preview' })).toBeDisabled()
  select('hi')
  const choose = screen.getByRole('button', { name: 'फ़ोल्डर चुनें और पूर्वावलोकन शुरू करें' })
  expect(choose).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(choose)
  expect(await screen.findByText('Notes-original.pdf')).toBeVisible()
  expect(screen.getByText(/1 अलग PDF/)).toBeVisible()
  expect(screen.getByText(/1 डुप्लिकेट कॉपी/)).toBeVisible()
  select('en')
  expect(screen.getByText('Notes-original.pdf')).toBeVisible()
  expect(screen.getByText(/1 distinct PDFs/)).toBeVisible()
  expect(preview).toHaveBeenCalledExactlyOnceWith()
  expect(stop).not.toHaveBeenCalled()
})

it('keeps the NotebookLM link behind the same consent in both languages', () => {
  const select = renderLocalized(<NotebookLmHandoffCard />)
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  select('hi')
  expect(screen.getByText(/Google के क्लाउड/)).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: /Google के साथ साझा करने की अनुमति/ }))
  expect(screen.getByRole('link', { name: 'मेरे ब्राउज़र में NotebookLM खोलें' })).toHaveAttribute(
    'href',
    'https://notebook.google.com/'
  )
  select('en')
  expect(screen.getByRole('checkbox')).toBeChecked()
  expect(screen.getByRole('link', { name: 'Open NotebookLM in my browser' })).toHaveAttribute(
    'rel',
    'noopener noreferrer'
  )
})

it('translates Telegram fields and a save receipt without resaving or changing the bridge data', async () => {
  const data = { enabled: false, chatId: '123456789', timeIst: '08:00', hasToken: true }
  const save = vi.fn(async () => data)
  const status = vi.fn(async () => data)
  vi.stubGlobal('jarvis', { ext: { 'telegram-nudges': { status, save } } })
  const select = renderLocalized(<TelegramNudgesCard />)
  await waitFor(() => expect(screen.getByLabelText('Telegram chat ID')).toHaveValue(data.chatId))
  select('hi')
  expect(screen.getByLabelText('Telegram चैट ID')).toHaveValue(data.chatId)
  fireEvent.click(screen.getByRole('button', { name: 'Telegram रिमाइंडर सहेजें' }))
  expect(await screen.findByText('सहेजा गया।')).toBeVisible()
  select('en')
  expect(screen.getByText('Saved.')).toBeVisible()
  expect(save).toHaveBeenCalledExactlyOnceWith({
    enabled: false,
    chatId: data.chatId,
    timeIst: data.timeIst
  })
  expect(status).toHaveBeenCalledTimes(1)
})

it('translates the quote controls and popup while leaving source excerpts verbatim', async () => {
  vi.mocked(api).mockResolvedValue([
    {
      id: 'quote-1',
      text: 'Unchanged quote',
      author: 'Original author',
      source_title: 'Original source',
      citation: 'page 42',
      source_excerpt: 'Before Unchanged quote after',
      mains_use_hint: 'Unchanged note',
      owner_verified: true
    }
  ])
  const select = renderLocalized(<QuoteBankCard />)
  expect(await screen.findByRole('region', { name: 'Verified quote popup' })).toBeVisible()
  select('hi')
  const popup = within(screen.getByRole('region', { name: 'सत्यापित उद्धरण पॉपअप' }))
  expect(popup.getByText('“Unchanged quote”')).toBeVisible()
  expect(popup.getByText('Original author — Original source (page 42)')).toBeVisible()
  expect(popup.getByText('Unchanged note')).toBeVisible()
  expect(screen.getByRole('button', { name: 'असत्यापित उद्धरण जोड़ें' })).toBeVisible()
  select('en')
  expect(screen.getByRole('button', { name: 'Dismiss' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})

it('translates wellbeing feedback while preserving the interval and off-by-default toggle', async () => {
  const settings = { enabled: false, intervalMinutes: 30 }
  const get = vi.fn(async () => settings)
  const save = vi.fn(async () => settings)
  vi.stubGlobal('jarvis', { ext: { wellbeing: { get, save } } })
  const select = renderLocalized(<WellbeingCard />)
  await waitFor(() => expect(screen.getByLabelText('Reminder interval (minutes)')).toHaveValue(30))
  select('hi')
  expect(screen.getByLabelText('आराम के रिमाइंडर चालू करें')).not.toBeChecked()
  expect(screen.getByLabelText('रिमाइंडर का अंतराल (मिनट)')).toHaveValue(30)
  fireEvent.click(screen.getByRole('button', { name: 'आराम की सेटिंग्स सहेजें' }))
  expect(await screen.findByText('सहेजा गया।')).toBeVisible()
  select('en')
  expect(screen.getByText('Saved.')).toBeVisible()
  expect(save).toHaveBeenCalledExactlyOnceWith(settings)
  expect(get).toHaveBeenCalledTimes(1)
})
