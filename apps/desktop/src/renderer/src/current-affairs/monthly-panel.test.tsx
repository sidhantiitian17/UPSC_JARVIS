import type { components } from '@jarvis/shared'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MonthlyPanel } from './monthly-panel'
import { LocaleProvider } from '../i18n/locale-context'

describe('Monthly saved headline review', () => {
  const originalBridge = Object.getOwnPropertyDescriptor(window, 'jarvis')
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  afterEach(() => {
    vi.restoreAllMocks()
    if (originalBridge) Object.defineProperty(window, 'jarvis', originalBridge)
    else Reflect.deleteProperty(window, 'jarvis')
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('loads only on explicit choice, marks coverage, previews escaped Markdown and changes pages', async () => {
    const result = (page: number): components['schemas']['MonthlyOut'] => ({
      month: '2027-01',
      timezone: 'Asia/Kolkata',
      page,
      limit: 50,
      position_start: page === 1 ? 1 : 51,
      position_end: page === 1 ? 50 : 51,
      total: 51,
      has_more: page === 1,
      items: [
        {
          source_id: 'synthetic',
          source_name: 'Fixture publisher',
          title: page === 1 ? 'Fictional policy' : 'Second page bulletin',
          url: 'https://example.invalid/fake',
          published_at: '2026-12-31T18:30:00+00:00',
          publication_date_ist: '2027-01-01',
          provenance: 'owner_supplied_snapshot',
          category: page === 1 ? 'bill' : null,
          syllabus_links: page === 1 ? [{ node_id: 'topic', title: 'Fixture topic' }] : []
        }
      ],
      markdown:
        page === 1
          ? '# January fixture\n1–50 of 51; not a complete month'
          : '# Page two\n51–51 of 51'
    })
    const bridge = vi.fn(async ({ path }: { path: string }) => ({
      status: 200,
      body: result(path.includes('page=2') ? 2 : 1)
    }))
    Object.defineProperty(window, 'jarvis', { configurable: true, value: { api: bridge } })
    const copy = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copy }
    })

    const { rerender } = render(
      <LocaleProvider locale="en">
        <MonthlyPanel />
      </LocaleProvider>
    )
    expect(bridge).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Publication month (IST)'), {
      target: { value: '2027-01' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Load monthly review' }))
    expect(await screen.findByText('Fictional policy')).toBeInTheDocument()
    expect(screen.getByText('Owner category: bill')).toBeInTheDocument()
    expect(screen.getByText('Fixture topic')).toBeInTheDocument()
    expect(screen.getByText('Saved entries 1–50 of 51')).toBeInTheDocument()
    expect(screen.getByLabelText('Markdown preview for this page')).toHaveValue(result(1).markdown)
    rerender(
      <LocaleProvider locale="hi">
        <MonthlyPanel />
      </LocaleProvider>
    )
    expect(screen.getByRole('region', { name: 'मासिक सुर्खियों की समीक्षा' })).toBeVisible()
    expect(screen.getByText('सहेजी गई प्रविष्टियाँ 1–50 / 51')).toBeVisible()
    expect(screen.getByText('मालिक की श्रेणी: विधेयक')).toBeVisible()
    expect(screen.getByText('Fictional policy')).toBeVisible()
    expect(screen.getByText('Fixture topic')).toBeVisible()
    expect(screen.getByLabelText('इस पृष्ठ का Markdown पूर्वावलोकन')).toHaveValue(
      result(1).markdown
    )
    expect(bridge).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'यह पृष्ठ कॉपी करें' }))
    await waitFor(() => expect(copy).toHaveBeenCalledWith(result(1).markdown))
    expect(bridge).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/current-affairs/monthly?month=2027-01&page=1'
      })
    )
    expect(await screen.findByText('यह पृष्ठ आपके क्लिपबोर्ड पर कॉपी किया गया।')).toBeVisible()
    rerender(
      <LocaleProvider locale="en">
        <MonthlyPanel />
      </LocaleProvider>
    )
    expect(screen.getByText('Copied this page to your clipboard.')).toBeVisible()
    expect(bridge).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByText('Second page bulletin')).toBeInTheDocument()
    expect(screen.queryByText('Fictional policy')).not.toBeInTheDocument()
    expect(screen.getByText('Unclassified')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Publication month (IST)'), {
      target: { value: '2027-02' }
    })
    expect(screen.queryByLabelText('Markdown preview for this page')).not.toBeInTheDocument()
    expect(copy).toHaveBeenCalledTimes(1)
  })

  it('drops a late response when the chosen month changes before it arrives', async () => {
    let resolve!: (value: object) => void
    const bridge = vi.fn(
      () =>
        new Promise<object>((done) => {
          resolve = done
        })
    )
    Object.defineProperty(window, 'jarvis', { configurable: true, value: { api: bridge } })
    render(<MonthlyPanel />)
    fireEvent.change(screen.getByLabelText('Publication month (IST)'), {
      target: { value: '2027-01' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Load monthly review' }))
    fireEvent.change(screen.getByLabelText('Publication month (IST)'), {
      target: { value: '2027-02' }
    })
    await act(async () =>
      resolve({
        status: 200,
        body: { month: '2027-01', page: 1, total: 0, items: [], markdown: 'Old month' }
      })
    )
    expect(screen.queryByLabelText('Markdown preview for this page')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy this page' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load monthly review' })).toBeEnabled()
  })
})
