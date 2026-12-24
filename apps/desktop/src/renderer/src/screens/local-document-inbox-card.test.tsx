import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalDocumentInboxCard } from './local-document-inbox-card'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('LocalDocumentInboxCard', () => {
  it('requires a rights acknowledgement, opens the native picker without a path, and clears results', async () => {
    const previewLocalDocumentInbox = vi.fn().mockResolvedValue({
      status: 'ok',
      documents: [{ name: 'notes.pdf', bytes: 100 }],
      duplicateCount: 1,
      limited: true
    })
    vi.stubGlobal('jarvis', {
      previewLocalDocumentInbox,
      stopLocalDocumentInbox: vi.fn().mockResolvedValue(undefined)
    })
    render(<LocalDocumentInboxCard />)
    const user = userEvent.setup()
    const scan = screen.getByRole('button', { name: 'Choose folder and start preview' })
    expect(scan).toBeDisabled()
    await user.click(scan)
    expect(previewLocalDocumentInbox).not.toHaveBeenCalled()
    await user.click(screen.getByRole('checkbox', { name: /permission to use them locally/ }))
    await user.click(scan)
    expect(previewLocalDocumentInbox).toHaveBeenCalledExactlyOnceWith()
    expect(await screen.findByText('notes.pdf')).toBeVisible()
    expect(screen.getByText(/duplicate copies hidden/)).toBeVisible()
    expect(screen.getByText(/scan limit reached/i)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Stop and clear preview' }))
    expect(screen.queryByText('notes.pdf')).not.toBeInTheDocument()
  })

  it('refreshes in foreground only, then stops and ignores an in-flight result on unmount', async () => {
    type InboxResult = Awaited<ReturnType<Window['jarvis']['refreshLocalDocumentInbox']>>
    const initial: InboxResult = { status: 'ok', documents: [], duplicateCount: 0, limited: false }
    let finish!: (value: InboxResult) => void
    const refreshLocalDocumentInbox = vi.fn().mockImplementation(
      () =>
        new Promise<InboxResult>((resolve) => {
          finish = resolve
        })
    )
    const stopLocalDocumentInbox = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('jarvis', {
      previewLocalDocumentInbox: vi.fn().mockResolvedValue(initial),
      refreshLocalDocumentInbox,
      stopLocalDocumentInbox
    })
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const browserWindow: Window = window
    const prev = browserWindow.setInterval.bind(browserWindow)
    const savedInterval = 91_000
    let tick!: () => void
    vi.spyOn(browserWindow, 'setInterval').mockImplementation((handler, interval, ...params) => {
      if (interval !== 15_000 || typeof handler !== 'function')
        return prev(handler, interval, ...params)
      tick = () => handler(...params)
      return savedInterval
    })
    const clear = vi.spyOn(browserWindow, 'clearInterval')
    const { unmount } = render(<LocalDocumentInboxCard />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('checkbox', { name: /permission to use them locally/ }))
    await user.click(screen.getByRole('button', { name: 'Choose folder and start preview' }))
    expect(await screen.findByText(/watching while settings is in front/i)).toBeVisible()
    tick()
    expect(refreshLocalDocumentInbox).not.toHaveBeenCalled()
    focused.mockReturnValue(true)
    tick()
    expect(refreshLocalDocumentInbox).toHaveBeenCalledExactlyOnceWith()
    unmount()
    expect(clear).toHaveBeenCalledWith(savedInterval)
    expect(stopLocalDocumentInbox).toHaveBeenCalledExactlyOnceWith()
    await act(async () => {
      finish({ ...initial, documents: [{ name: 'stale.pdf', bytes: 100 }] })
    })
    tick()
    expect(refreshLocalDocumentInbox).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('stale.pdf')).not.toBeInTheDocument()
  })
})
