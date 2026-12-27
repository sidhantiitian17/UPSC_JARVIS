import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PrivacyPanel } from './privacy-panel'
import { FEED_KEY } from '../lecture/feed'
import { GateProvider, useGate } from '../gate/gate-host'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'

const cat = (id: string, title: string, count: number, warning = 'Be careful.'): object => ({
  id,
  title,
  description: `${title} description`,
  warning,
  count,
  where: 'The database file in your JARVIS data folder (this PC only).',
  retention: 'Kept until you delete it.'
})
const SUMMARY = {
  categories: [
    cat(
      'library',
      'Library text',
      3,
      'Deleting this also removes the sessions tied to those books.'
    ),
    cat('study_history', 'Study history', 12),
    cat('review', 'Review cards', 40),
    cat('ai_cache', 'AI cache and usage log', 100)
  ],
  locations: {
    data_dir: 'C:\\Users\\me\\AppData\\Roaming\\jarvis',
    vault_path: 'D:\\Vault',
    library_path: null
  },
  notes: [
    'API keys are stored encrypted by your operating system on this PC only.',
    'Nothing leaves this PC except the AI requests you trigger.'
  ]
}

function setup(): ReturnType<typeof vi.fn> {
  let current = SUMMARY
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.method === 'GET' && req.path === '/privacy/summary')
      return { status: 200, body: current }
    if (req.method === 'DELETE' && req.path.startsWith('/privacy/')) {
      const id = req.path.split('/')[2].split('?')[0]
      current = {
        ...current,
        categories: current.categories.map((c) =>
          (c as { id: string }).id === id ? { ...(c as object), count: 0 } : c
        )
      }
      return { status: 200, body: current }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  return api
}

function OpenGateProbe(): React.JSX.Element {
  const { openGate } = useGate()
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => openGate({ sessionId: 3, documentId: 7 })}>Open recall gate</button>
      <button onClick={() => navigate('/other')}>External route</button>
    </>
  )
}
function mount(): void {
  render(
    <MemoryRouter>
      <GateProvider>
        <main id="main-content" tabIndex={-1}>
          <button>Other settings</button>
          <OpenGateProbe />
          <PrivacyPanel />
        </main>
      </GateProvider>
    </MemoryRouter>
  )
}

afterEach(() => {
  localStorage.removeItem(FEED_KEY)
  localStorage.removeItem('other-study-state')
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('PrivacyPanel', () => {
  it('clears only the local lecture list after confirmation, and keeps it on cancel', async () => {
    const api = setup()
    localStorage.setItem(
      FEED_KEY,
      JSON.stringify([{ id: 'exampleID01', title: 'Private lecture', topic: 'p1' }])
    )
    localStorage.setItem('other-study-state', 'keep')
    mount()
    const clear = await screen.findByRole('button', { name: 'Clear local lecture list' })
    await userEvent.click(clear)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('local lecture list')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep my data' }))
    expect(localStorage.getItem(FEED_KEY)).not.toBeNull()
    await userEvent.click(clear)
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete permanently'
      })
    )
    await waitFor(() => expect(localStorage.getItem(FEED_KEY)).toBeNull())
    expect(localStorage.getItem('other-study-state')).toBe('keep')
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
    await waitFor(() => expect(clear).toBeDisabled())
  })

  it('does not delete a changed lecture list using a stale confirmation', async () => {
    setup()
    localStorage.setItem(FEED_KEY, 'old-value')
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Clear local lecture list' }))
    localStorage.setItem(FEED_KEY, 'new-value')
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete permanently'
      })
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(localStorage.getItem(FEED_KEY)).toBe('new-value')
  })

  it('lists each category with its count, location and retention', async () => {
    setup()
    mount()
    const list = await screen.findByRole('list', { name: /stored data/i })
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    expect(within(list).getByText('Study history')).toBeInTheDocument()
    expect(within(list).getByText(/12 items/i)).toBeInTheDocument()
    expect(within(list).getAllByText(/kept until you delete it/i)).toHaveLength(4)
  })

  it('shows where things live and the privacy notes', async () => {
    setup()
    mount()
    expect(await screen.findByText(/C:\\Users\\me\\AppData\\Roaming\\jarvis/)).toBeInTheDocument()
    expect(screen.getByText(/D:\\Vault/)).toBeInTheDocument()
    expect(screen.getByText(/encrypted by your operating system/i)).toBeInTheDocument()
    expect(screen.getByText(/nothing leaves this pc/i)).toBeInTheDocument()
  })

  it('asks for confirmation, with the warning, before deleting', async () => {
    const api = setup()
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /delete library text/i }))
    const confirm = await screen.findByRole('alertdialog')
    expect(confirm).toHaveTextContent(/sessions tied to those books/i)
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
    await userEvent.click(within(confirm).getByRole('button', { name: /keep my data/i }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
  })

  it('deletes a category after confirmation and refreshes the count', async () => {
    const api = setup()
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /delete review cards/i }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /delete permanently/i
      })
    )
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'DELETE',
        path: '/privacy/review?confirm=yes',
        body: undefined
      })
    )
    expect(await screen.findByText(/^0 items/)).toBeInTheDocument()
  })

  it('never offers a primary delete button', async () => {
    setup()
    mount()
    await screen.findByRole('list', { name: /stored data/i })
    expect(
      screen.getAllByRole('button').filter((b) => b.getAttribute('data-variant') === 'primary')
    ).toHaveLength(0)
  })

  it('shows a friendly error when the summary cannot load', async () => {
    ;(window as unknown as { jarvis: unknown }).jarvis = {
      platform: 'test',
      api: vi.fn(async () => ({ status: 500, body: null })),
      status: async () => ({ ready: true })
    }
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
  })
})

it('isolates the entire background, starts safely, traps focus, and cancels without a delete', async () => {
  const api = setup()
  mount()
  const library = await screen.findByRole('button', { name: 'Delete Library text' })
  const review = screen.getByRole('button', { name: 'Delete Review cards' })
  await userEvent.click(library)
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete Library text?' })
  expect(dialog).toHaveClass('study-confirm-overlay')
  expect(dialog.querySelector('.study-confirm-content')).toContainElement(
    within(dialog).getByRole('button', { name: 'Keep my data' })
  )
  const keep = within(dialog).getByRole('button', { name: 'Keep my data' })
  const confirm = within(dialog).getByRole('button', { name: 'Delete permanently' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(library.closest('[inert]')).not.toBeNull()
  expect(keep).toHaveFocus()
  await userEvent.tab({ shift: true })
  expect(confirm).toHaveFocus()
  await userEvent.tab()
  expect(keep).toHaveFocus()
  // Synthetic event on an inert control must not replace the exact pending category.
  fireEvent.click(review)
  expect(dialog).toHaveAccessibleName('Delete Library text?')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(library).toHaveFocus()
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
})

it('recall gate preempts a pending destructive confirmation and stale action cannot delete', async () => {
  const api = setup()
  mount()
  const opener = await screen.findByRole('button', { name: 'Delete Library text' })
  const gate = screen.getByRole('button', { name: 'Open recall gate' })
  await userEvent.click(opener)
  const oldConfirm = within(await screen.findByRole('alertdialog')).getByRole('button', {
    name: 'Delete permanently'
  })
  fireEvent.click(gate)
  await waitFor(() =>
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete Library text?' })
    ).not.toBeInTheDocument()
  )
  fireEvent.click(oldConfirm)
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
})

it('consumes one exact confirmation while deletion is in flight and blocks a second category', async () => {
  const api = setup()
  const original = api.getMockImplementation()
  let finish: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  api.mockImplementation(async (req) => {
    if (req.method === 'DELETE') await pending
    return original?.(req)
  })
  mount()
  const library = await screen.findByRole('button', { name: 'Delete Library text' })
  const review = screen.getByRole('button', { name: 'Delete Review cards' })
  await userEvent.click(library)
  const dialog = await screen.findByRole('alertdialog')
  const confirm = within(dialog).getByRole('button', { name: 'Delete permanently' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  fireEvent.click(review)
  expect(dialog).toHaveAccessibleName('Delete Library text?')
  expect(confirm).toBeDisabled()
  expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(1)
  expect(api).toHaveBeenCalledWith({
    method: 'DELETE',
    path: '/privacy/library?confirm=yes',
    body: undefined
  })
  finish?.()
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(await screen.findByText(/^0 items/)).toBeInTheDocument()
})

it('cancels an unconfirmed destructive request on external route change', async () => {
  const api = setup()
  mount()
  const opener = await screen.findByRole('button', { name: 'Delete Library text' })
  const other = screen.getByRole('button', { name: 'External route' })
  await userEvent.click(opener)
  const oldConfirm = within(await screen.findByRole('alertdialog')).getByRole('button', {
    name: 'Delete permanently'
  })
  fireEvent.click(other)
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  fireEvent.click(oldConfirm)
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
})

it('withholds deletion controls after an unknown result until a fresh summary succeeds', async () => {
  const api = setup()
  const original = api.getMockImplementation()
  let summaryReads = 0
  api.mockImplementation(async (req) => {
    if (req.method === 'DELETE') return { status: 500, body: null }
    if (req.path === '/privacy/summary' && ++summaryReads === 2) return { status: 500, body: null }
    return original?.(req)
  })
  mount()
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Review cards' }))
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete permanently'
    })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not confirm the deletion outcome/i
  )
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(screen.queryByRole('button', { name: 'Delete Library text' })).not.toBeInTheDocument()
  expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Retry summary' }))
  expect(await screen.findByRole('button', { name: 'Delete Library text' })).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

function RemountingPrivacy(): React.JSX.Element {
  const location = useLocation()
  return <PrivacyPanel key={location.pathname} />
}

it('never exposes a stale summary after remount during an admitted deletion', async () => {
  const api = setup()
  const original = api.getMockImplementation()
  let finish: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  api.mockImplementation(async (req) => {
    if (req.method === 'DELETE') await pending
    return original?.(req)
  })
  render(
    <MemoryRouter>
      <GateProvider>
        <main id="main-content" tabIndex={-1}>
          <OpenGateProbe />
          <RemountingPrivacy />
        </main>
      </GateProvider>
    </MemoryRouter>
  )
  const route = screen.getByRole('button', { name: 'External route' })
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Library text' }))
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete permanently'
    })
  )
  fireEvent.click(route)
  await waitFor(() =>
    expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(1)
  )
  finish?.()
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  // A remounted panel must fetch the post-settlement state, not enable a pre-delete count.
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Delete Library text' })).toBeDisabled()
  )
  expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(1)
})

function localizedPrivacy(locale: 'en' | 'hi'): React.JSX.Element {
  return (
    <LocaleProvider locale={locale}>
      <MemoryRouter>
        <GateProvider>
          <main id="main-content" tabIndex={-1}>
            <PrivacyPanel />
          </main>
        </GateProvider>
      </MemoryRouter>
    </LocaleProvider>
  )
}

it('keeps the exact deletion request and focus across locale switches until explicit confirmation', async () => {
  const api = setup()
  const view = render(localizedPrivacy('en'))
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Review cards' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Delete Review cards?' })
  expect(dialog).toHaveTextContent('Delete Review cards? 40 items will be removed.')
  expect(dialog).toHaveTextContent('Be careful.')
  expect(within(dialog).getByRole('button', { name: 'Keep my data' })).toHaveFocus()
  const before = api.mock.calls.length
  view.rerender(localizedPrivacy('hi'))
  const hiDialog = screen.getByRole('alertdialog', { name: 'Review cards हटाएँ?' })
  expect(hiDialog).toHaveTextContent('Review cards हटाएँ? 40 आइटम हट जाएँगे।')
  expect(hiDialog).toHaveTextContent('Be careful.')
  expect(within(hiDialog).getByRole('button', { name: 'मेरा डेटा रखें' })).toHaveFocus()
  expect(api).toHaveBeenCalledTimes(before)
  view.rerender(localizedPrivacy('en'))
  expect(screen.getByRole('alertdialog', { name: 'Delete Review cards?' })).toHaveTextContent(
    '40 items'
  )
  expect(api).toHaveBeenCalledTimes(before)
  view.rerender(localizedPrivacy('hi'))
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'मेरा डेटा रखें' })
  )
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Review cards हटाएँ' }))
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'स्थायी रूप से हटाएँ' })
  )
  await waitFor(() =>
    expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toEqual([
      [
        {
          method: 'DELETE',
          path: '/privacy/review?confirm=yes',
          body: undefined
        }
      ]
    ])
  )
  expect(await screen.findByText(/^0 आइटम/)).toBeInTheDocument()
})

it('localizes the local lecture warning but never authorizes a changed list across a locale switch', async () => {
  const api = setup()
  localStorage.setItem(FEED_KEY, 'old-list')
  localStorage.setItem('other-study-state', 'keep')
  const view = render(localizedPrivacy('en'))
  await userEvent.click(await screen.findByRole('button', { name: 'Clear local lecture list' }))
  expect(screen.getByRole('alertdialog')).toHaveTextContent(
    'a list kept with another study database stays with it'
  )
  localStorage.setItem(FEED_KEY, 'new-list')
  view.rerender(localizedPrivacy('hi'))
  const dialog = screen.getByRole('alertdialog', { name: 'स्थानीय लेक्चर सूची हटाएँ?' })
  expect(dialog).toHaveTextContent('दूसरे अध्ययन डेटाबेस के साथ सहेजी सूची उसी के साथ रहती है।')
  await userEvent.click(within(dialog).getByRole('button', { name: 'स्थायी रूप से हटाएँ' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(localStorage.getItem(FEED_KEY)).toBe('new-list')
  expect(localStorage.getItem('other-study-state')).toBe('keep')
  expect(api.mock.calls.filter(([req]) => req.method === 'DELETE')).toHaveLength(0)
})
