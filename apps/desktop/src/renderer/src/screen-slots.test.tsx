import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenSlots } from './screen-slots'
import { buildSlots, type SlotLoader } from './slot-files'

const panel =
  (text: string): SlotLoader =>
  async () => ({ default: () => <p>{text}</p> })

function show(files: Record<string, SlotLoader>): HTMLElement {
  return render(
    <ScreenSlots slots={buildSlots(files)} screen="mains">
      <h1>Mains</h1>
    </ScreenSlots>
  ).container
}

describe('screen slots', () => {
  afterEach(() => vi.restoreAllMocks())

  it('places panels above and below their own screen, lowest order first', async () => {
    const container = show({
      './slots/mains.bottom.100.last.tsx': panel('last'),
      './slots/mains.bottom.20.middle.tsx': panel('middle'),
      './slots/mains.top.10.first.tsx': panel('first'),
      './slots/today.top.10.other.tsx': panel('other screen')
    })
    await screen.findByText('last')
    await screen.findByText('first')
    expect(container).toHaveTextContent(/^firstMainsmiddlelast$/)
  })

  it('keeps the screen and other panels when one throws or fails to import', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    show({
      './slots/mains.top.10.broken-panel.tsx': async () => ({
        default: () => {
          throw new Error('render')
        }
      }),
      './slots/mains.top.20.missing.tsx': () => Promise.reject(new Error('import')),
      './slots/mains.top.30.good.tsx': panel('good')
    })
    expect(await screen.findByText('good')).toBeInTheDocument()
    expect(await screen.findByText(/“broken panel” panel could not load/)).toBeInTheDocument()
    expect(await screen.findByText(/“missing” panel could not load/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mains' })).toBeInTheDocument()
  })

  it('adds nothing to a screen without panels', () => {
    expect(show({}).innerHTML).toBe('<h1>Mains</h1>')
  })

  it.each(['mainz.top.10.x', 'mains.left.10.x', 'mains.top.x', 'mains.top.10.Bad_Name'])(
    'refuses the file name %s',
    (name) => {
      expect(() => buildSlots({ [`./slots/${name}.tsx`]: panel('x') })).toThrow(name)
    }
  )
})
