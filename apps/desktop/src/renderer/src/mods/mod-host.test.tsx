import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { ModSlot } from './mod-frame'
import { LocaleProvider } from '../i18n/locale-context'
import type { Locale } from '../i18n/catalogue'
import { ModHostProvider } from './mod-host'
import type { InstalledMod, ModManifest, ModsView } from './mod-packages'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

const DIGEST = 'a'.repeat(64)

function mod(id: string, manifest: Partial<ModManifest> = {}): InstalledMod {
  return {
    id,
    digest: DIGEST,
    enabled: true,
    damaged: false,
    granted: ['storage', 'toast', 'navigate'],
    previous_version: null,
    last_error: null,
    manifest: {
      format: 1,
      id,
      name: `Name ${id}`,
      version: '1.0.0',
      description: 'd',
      author: null,
      entry: 'mod.js',
      style: null,
      slots: [{ slot: 'band', title: `Band ${id}`, height: 400 }],
      commands: [],
      capabilities: ['storage', 'toast', 'navigate'],
      theme: null,
      ...manifest
    }
  }
}

const view = (mods: InstalledMod[], more: Partial<ModsView> = {}): ModsView => ({
  available: true,
  folder: '/data/mods/drop',
  safe_mode: false,
  safe_mode_forced: false,
  state_unreadable: false,
  mods,
  drafts: [],
  ...more
})

let current: ModsView
beforeEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (path.endsWith('/storage')) return { values: { a: 1 } } as never
    if (path.endsWith('/error')) return null as never
    if (method === 'POST' && path.endsWith('/disable'))
      current = view(current.mods.map((m) => ({ ...m, enabled: !path.includes(`/${m.id}/`) })))
    return current as never
  })
})

function Where(): React.JSX.Element {
  return <output>{useLocation().pathname}</output>
}

function open(next: ModsView): void {
  current = next
  render(
    <MemoryRouter initialEntries={['/today']}>
      <ModHostProvider>
        <Where />
        <ModSlot slot="band" />
        <ModSlot slot="side" />
      </ModHostProvider>
    </MemoryRouter>
  )
}

async function frameOf(title: string): Promise<{
  frame: HTMLIFrameElement
  say: (message: Record<string, unknown>) => void
  heard: ReturnType<typeof vi.spyOn>
}> {
  const frame = (await screen.findByTitle(title)) as HTMLIFrameElement
  await waitFor(() => expect(frame).toHaveAttribute('src'))
  const target = frame.contentWindow!
  return {
    frame,
    heard: vi.spyOn(target, 'postMessage').mockImplementation(() => undefined),
    say: (message) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', { source: target, data: { jarvisMod: 1, ...message } })
        )
      })
  }
}

it('runs a mod only in a script-only sandbox with no app origin', async () => {
  open(view([mod('one')]))
  const { frame, say, heard } = await frameOf('Band one (mod)')
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('allow')).toBe('')
  expect(frame.getAttribute('src')).toBe(`jarvis-mod://one/${DIGEST}/frame.html`)
  expect(frame.style.height).toBe('120px') // a band cannot take over the window
  expect(screen.getByText('Mod: Name one')).toBeVisible()
  say({ type: 'hello' })
  const init = heard.mock.calls[0][0] as Record<string, unknown>
  expect(init).toMatchObject({ type: 'init', slot: 'band' })
  expect(JSON.stringify(init)).not.toMatch(/token|127\.0\.0\.1/i)
})

it('ignores messages that do not come from a mod frame', async () => {
  open(view([mod('one')]))
  const { heard } = await frameOf('Band one (mod)')
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { source: window, data: { jarvisMod: 1, type: 'hello' } })
    )
  })
  expect(heard).not.toHaveBeenCalled()
})

it.each([
  ['safe mode', view([mod('one')], { safe_mode: true })],
  ['a mod that is off', view([{ ...mod('one'), enabled: false }])],
  ['a damaged mod', view([{ ...mod('one'), damaged: true, manifest: null }])]
])('runs nothing for %s', async (_, next) => {
  open(next)
  await waitFor(() => expect(api).toHaveBeenCalled())
  await act(async () => undefined)
  expect(document.querySelector('iframe')).toBeNull()
})

it('keeps the app and other mods up when one mod fails, and can restart or stop it', async () => {
  open(view([mod('bad'), mod('good')]))
  const bad = await frameOf('Band bad (mod)')
  bad.say({ type: 'error', message: 'TypeError: x (line 2)', fatal: true })
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Name bad stopped. TypeError: x (line 2)')
  expect(screen.queryByTitle('Band bad (mod)')).toBeNull()
  expect(screen.getByTitle('Band good (mod)')).toBeVisible()
  expect(api).toHaveBeenCalledWith('POST', '/mod-packages/bad/error', {
    digest: DIGEST,
    message: 'TypeError: x (line 2)'
  })
  fireEvent.click(within(alert).getByRole('button', { name: 'Restart mod' }))
  const again = await frameOf('Band bad (mod)')
  again.say({ type: 'error', message: 'again', fatal: true })
  fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.getByTitle('Band good (mod)')).toBeVisible()
})

it('lets a mod change screens only after the owner used it', async () => {
  open(view([mod('one')]))
  const { frame, say, heard } = await frameOf('Band one (mod)')
  const go = (id: number): void =>
    say({ type: 'call', id, method: 'navigate', params: { screen: 'mains' } })
  go(1)
  await waitFor(() =>
    expect(heard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, ok: false, code: 'unavailable' }),
      '*'
    )
  )
  expect(screen.getByText('/today')).toBeVisible()
  frame.focus()
  go(2)
  expect(await screen.findByText('/mains')).toBeVisible()
})

it('shows toasts as plain text with the mod name', async () => {
  open(view([mod('one')]))
  const { say } = await frameOf('Band one (mod)')
  say({ type: 'call', id: 1, method: 'toast', params: { text: '<b>hi</b>' } })
  expect(await screen.findByText('<b>hi</b>')).toBeVisible()
  expect(screen.getByText('Mod: Name one', { selector: '.text-xs.text-muted' })).toBeVisible()
})

it('sends a command to the one mod that owns it, with the text after it', async () => {
  const commands = [{ name: 'pomodoro', title: 'Start' }]
  open(view([mod('one', { slots: [], commands }), mod('two', { slots: [] })]))
  const one = await frameOf('Name one (mod)')
  const two = await frameOf('Name two (mod)')
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
  const input = await screen.findByLabelText('Mod command')
  expect(input).toHaveFocus()
  const enter = (text: string): void => {
    fireEvent.change(input, { target: { value: text } })
    fireEvent.submit(input)
  }
  enter('/nope')
  expect(await screen.findByRole('alert')).toHaveTextContent('No running mod has this command.')
  enter('/pomodoro 25')
  expect(await screen.findByRole('alert')).toHaveTextContent('Name one is not running yet.')
  one.say({ type: 'ready' })
  enter('/pomodoro 25')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(one.heard).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'event',
      name: 'command',
      detail: { name: 'pomodoro', args: '25' }
    }),
    '*'
  )
  expect(two.heard).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'command' }), '*')
})

it('tells every slot of a mod, and only that mod, when it saved something', async () => {
  const slots: ModManifest['slots'] = [
    { slot: 'band', title: 'B', height: 100 },
    { slot: 'side', title: 'S', height: 100 }
  ]
  open(view([mod('one', { slots }), mod('two')]))
  const band = await frameOf('B (mod)')
  const side = await frameOf('S (mod)')
  const other = await frameOf('Band two (mod)')
  band.say({ type: 'call', id: 1, method: 'storage.set', params: { key: 'k', value: [1] } })
  const saved = [expect.objectContaining({ name: 'storage', detail: { key: 'k' } }), '*'] as const
  await waitFor(() => expect(side.heard).toHaveBeenCalledWith(...saved))
  expect(band.heard).toHaveBeenCalledWith(...saved)
  expect(other.heard).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledWith('PUT', '/mod-packages/one/storage', { key: 'k', value: [1] })
})

it('leaves the app usable when the mods list cannot be read', async () => {
  vi.mocked(api).mockRejectedValue(new Error('down'))
  render(
    <MemoryRouter>
      <ModHostProvider>
        <p>app</p>
      </ModHostProvider>
    </MemoryRouter>
  )
  await waitFor(() => expect(api).toHaveBeenCalled())
  expect(screen.getByText('app')).toBeVisible()
})

it('localizes only app-owned mod frame chrome, preserves exact mod title/error and avoids reconnect on locale change', async () => {
  current = view([mod('one')])
  const component = (locale: Locale): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter initialEntries={['/today']}>
        <ModHostProvider>
          <ModSlot slot="band" />
        </ModHostProvider>
      </MemoryRouter>
    </LocaleProvider>
  )
  const ui = render(component('en'))
  const { frame, say } = await frameOf('Band one (mod)')
  const reads = vi.mocked(api).mock.calls.length
  ui.rerender(component('hi'))
  const localized = screen.getByTitle('Band one (मॉड)')
  expect(localized).toBe(frame)
  expect(localized).toHaveAttribute('src', `jarvis-mod://one/${DIGEST}/frame.html`)
  expect(localized).toHaveAttribute('sandbox', 'allow-scripts')
  expect(vi.mocked(api).mock.calls).toHaveLength(reads)
  say({ type: 'error', message: 'Raw script error', fatal: true })
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Name one रुक गया। Raw script error')
  ui.rerender(component('en'))
  expect(alert).toHaveTextContent('Name one stopped. Raw script error')
  expect(screen.queryByTitle('Band one (mod)')).toBeNull()
  fireEvent.click(within(alert).getByRole('button', { name: 'Restart mod' }))
  expect(await screen.findByTitle('Band one (mod)')).toBeVisible()
})
