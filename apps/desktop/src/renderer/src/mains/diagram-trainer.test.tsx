import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { DiagramTrainer } from './diagram-trainer'

it('offers four accessible distinct original templates and explains their uses', () => {
  render(<DiagramTrainer />)
  expect(screen.queryByRole('group', { name: /flowchart/i })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  const selector = screen.getByLabelText('Diagram template')
  expect(screen.getByRole('group', { name: /flowchart/i })).toBeVisible()
  expect(screen.getByText(/sequence of causes or steps/i)).toBeVisible()
  for (const [value, name] of [
    ['hub', /hub-and-spoke/i],
    ['comparison', /comparison/i],
    ['timeline', /timeline/i]
  ] as const) {
    fireEvent.change(selector, { target: { value } })
    expect(screen.getByRole('group', { name })).toBeVisible()
    expect(screen.getByRole('heading', { name })).toBeVisible()
  }
  expect(screen.getByText(/no answer, score or xp/i)).toBeVisible()
})

it('keeps editable labels transient, clears on reset/switch/close and never calls a bridge', () => {
  const api = vi.fn()
  const old = Object.getOwnPropertyDescriptor(window, 'jarvis')
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  try {
    const { unmount } = render(<DiagramTrainer />)
    const open = (): void => {
      fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
    }
    open()
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'My private label' } })
    expect(screen.getByRole('group', { name: /my private label/i })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Reset labels' }))
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Different label' } })
    fireEvent.change(screen.getByLabelText('Diagram template'), { target: { value: 'hub' } })
    fireEvent.change(screen.getByLabelText('Diagram template'), { target: { value: 'flowchart' } })
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Close resets' } })
    open()
    open()
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'x'.repeat(40) } })
    expect(screen.getByLabelText('First step')).toHaveValue('x'.repeat(24))
    unmount()
    render(<DiagramTrainer />)
    open()
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    expect(api).not.toHaveBeenCalled()
  } finally {
    if (old) Object.defineProperty(window, 'jarvis', old)
    else Reflect.deleteProperty(window, 'jarvis')
  }
})

it('clips even short wide Unicode labels within their own node and keeps their full meaning', () => {
  render(<DiagramTrainer />)
  fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  const wide = 'Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢'
  fireEvent.change(screen.getByLabelText('First step'), { target: { value: wide } })
  const diagram = screen.getByRole('group', { name: /Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢/ })
  const glyphs = Array.from(diagram.querySelectorAll('text'))
  expect(glyphs).toHaveLength(3)
  for (const glyph of glyphs) {
    const match = /^url\(#(.+)\)$/.exec(glyph.getAttribute('clip-path') ?? '')
    expect(match).not.toBeNull()
    const clip = Array.from(diagram.querySelectorAll('clipPath')).find((x) => x.id === match?.[1])
    const node = glyph.parentElement?.querySelector('rect')
    const interior = clip?.querySelector('rect')
    expect(Number(interior?.getAttribute('width'))).toBeLessThan(
      Number(node?.getAttribute('width'))
    )
    expect(Number(interior?.getAttribute('x'))).toBeGreaterThan(Number(node?.getAttribute('x')))
  }
  expect(glyphs[0].parentElement?.querySelector('title')).toHaveTextContent(wide)
  expect(glyphs[0]).not.toHaveAttribute('textLength')
  expect(screen.getByLabelText('First step')).toHaveValue(wide)
})

describe('timed diagram sketch', () => {
  function openTrainer(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  }

  function startSketch(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Start timed sketch' }))
  }

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('starts only on an explicit click, clears old labels and holds the selected template', () => {
    render(<DiagramTrainer />)
    openTrainer()
    const template = screen.getByLabelText('Diagram template')
    fireEvent.change(template, { target: { value: 'hub' } })
    fireEvent.change(screen.getByLabelText('Central issue'), { target: { value: 'Old sketch' } })
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Sketch time limit'), { target: { value: '90' } })
    startSketch()

    expect(screen.getByRole('timer')).toHaveTextContent('1:30')
    expect(template).toBeDisabled()
    expect(screen.getByLabelText('Sketch time limit')).toBeDisabled()
    expect(screen.getByLabelText('Central issue')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Central issue'), { target: { value: 'Urban trees' } })
    expect(screen.getByRole('group', { name: /urban trees/i })).toBeVisible()
  })

  it('freezes a sketch when the countdown reaches zero, including after delayed ticks', () => {
    vi.useFakeTimers()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
    render(<DiagramTrainer />)
    openTrainer()
    startSketch()
    const field = screen.getByLabelText('First step')
    fireEvent.change(field, { target: { value: 'Owned sketch' } })
    clock.mockReturnValue(1_100)
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByRole('timer')).toHaveTextContent('0:59')
    clock.mockReturnValue(65_100)
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByText(/time is up.*1:00/i)).toBeVisible()
    expect(field).toHaveValue('Owned sketch')
    expect(field).toHaveAttribute('readonly')
    expect(screen.getByRole('heading', { name: 'Check your sketch' })).toBeVisible()
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
  })

  it('rejects an edit arriving after its deadline before a scheduled tick', () => {
    vi.useFakeTimers()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
    render(<DiagramTrainer />)
    openTrainer()
    startSketch()
    const field = screen.getByLabelText('First step')
    fireEvent.change(field, { target: { value: 'In time' } })
    clock.mockReturnValue(60_100)
    fireEvent.change(field, { target: { value: 'Too late' } })

    expect(field).toHaveValue('In time')
    expect(screen.getByText(/time is up.*1:00/i)).toBeVisible()
  })

  it('records actual early finish time and drops the review when starting a fresh sketch', () => {
    vi.useFakeTimers()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(500)
    render(<DiagramTrainer />)
    openTrainer()
    startSketch()
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Local sketch' } })
    clock.mockReturnValue(12_900)
    fireEvent.click(screen.getByRole('button', { name: 'Finish sketch' }))
    expect(screen.getByText(/finished.*0:12/i)).toBeVisible()
    expect(screen.getByText(/no answer, score or xp/i)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Start a fresh sketch' }))
    expect(screen.queryByRole('heading', { name: 'Check your sketch' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels old timer callbacks on close and keeps a new practice independent', () => {
    vi.useFakeTimers()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10)
    const { unmount } = render(<DiagramTrainer />)
    openTrainer()
    startSketch()
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Old labels' } })
    openTrainer()
    expect(vi.getTimerCount()).toBe(0)
    clock.mockReturnValue(60_010)
    openTrainer()
    expect(screen.getByLabelText('First step')).toHaveValue('Cause')
    startSketch()
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByRole('timer')).toHaveTextContent('1:00')
    expect(screen.getByLabelText('First step')).toHaveValue('')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

import { suggestDiagram } from './diagram-suggestion'

it('suggests a template from intent and applies it transiently (M7.13)', () => {
  expect(suggestDiagram('sequence').template).toBe('flowchart')
  expect(suggestDiagram('dimensions').template).toBe('hub')
  expect(suggestDiagram('comparison').template).toBe('comparison')
  expect(suggestDiagram('chronology').template).toBe('timeline')
  const api = vi.fn()
  const oldBridge = Object.getOwnPropertyDescriptor(window, 'jarvis')
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  try {
    render(<DiagramTrainer />)
    fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
    fireEvent.change(screen.getByLabelText(/what must the diagram show/i), {
      target: { value: 'dimensions' }
    })
    expect(screen.getByText(/suggested: hub-and-spoke/i)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Suggest diagram' }))
    expect(screen.getByRole('group', { name: /hub-and-spoke/i })).toBeVisible()
    expect(screen.getByText(/nothing is saved automatically/i)).toBeVisible()
    expect(api).not.toHaveBeenCalled()
  } finally {
    if (oldBridge) Object.defineProperty(window, 'jarvis', oldBridge)
    else Reflect.deleteProperty(window, 'jarvis')
  }
})

describe('diagram editor with explicit save (M7.18 remainder)', () => {
  function mockBridge(handler: (method: string, path: string, body?: unknown) => unknown): {
    api: ReturnType<typeof vi.fn>
    restore: () => void
  } {
    const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => ({
      status: 200,
      body: handler(req.method, req.path, req.body)
    }))
    const old = Object.getOwnPropertyDescriptor(window, 'jarvis')
    Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
    return {
      api,
      restore: () => {
        if (old) Object.defineProperty(window, 'jarvis', old)
        else Reflect.deleteProperty(window, 'jarvis')
      }
    }
  }

  it('adds nodes, connections and freehand strokes, then saves the scene per template', async () => {
    const calls: [string, string, unknown][] = []
    const { restore } = mockBridge((method, path, body) => {
      calls.push([method, path, body])
      return {
        template: 'flowchart',
        revision: 0,
        scene: (body as { scene: unknown }).scene,
        updated_at: 'now'
      }
    })
    try {
      render(<DiagramTrainer />)
      fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
      fireEvent.click(screen.getByRole('button', { name: 'Add node' }))
      fireEvent.change(screen.getByLabelText('Extra node 1'), { target: { value: 'Evidence' } })
      fireEvent.change(screen.getByLabelText('Connect from'), { target: { value: 't2' } })
      fireEvent.change(screen.getByLabelText('Connect to'), { target: { value: 'extra-1' } })
      fireEvent.click(screen.getByRole('button', { name: 'Add connection' }))
      fireEvent.click(screen.getByRole('button', { name: 'Draw strokes' }))
      const svg = screen.getByRole('group', { name: /flowchart/i })
      fireEvent.pointerDown(svg, { clientX: 10, clientY: 12 })
      fireEvent.pointerMove(svg, { clientX: 40, clientY: 30 })
      fireEvent.pointerUp(svg)
      expect(screen.getByRole('group', { name: /1 freehand stroke/i })).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Save sketch' }))
      expect(await screen.findByText(/sketch saved for this template/i)).toBeVisible()
      expect(calls).toHaveLength(1)
      const [method, path, body] = calls[0] as [
        string,
        string,
        {
          revision: unknown
          scene: { nodes: { label: string }[]; edges: unknown[]; strokes: { points: unknown[] }[] }
        }
      ]
      expect(method).toBe('PUT')
      expect(path).toBe('/mains/diagram-sketches/flowchart')
      expect(body.revision).toBeNull()
      expect(body.scene.nodes.map((n) => n.label)).toContain('Evidence')
      expect(body.scene.edges).toContainEqual({ from_node: 't2', to_node: 'extra-1' })
      expect(body.scene.strokes[0].points.length).toBeGreaterThanOrEqual(2)
    } finally {
      restore()
    }
  })

  it('sends zero PUTs while typing labels and editing, then exactly one PUT on Save sketch', async () => {
    const calls: [string, string, unknown][] = []
    const { restore } = mockBridge((method, path, body) => {
      calls.push([method, path, body])
      return {
        template: 'flowchart',
        revision: 0,
        scene: (body as { scene: unknown }).scene,
        updated_at: 'now'
      }
    })
    const puts = (): [string, string, unknown][] => calls.filter(([method]) => method === 'PUT')
    try {
      render(<DiagramTrainer />)
      fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
      // Typing labels keystroke by keystroke is local-only: no autosave.
      for (const value of ['R', 'Ra', 'Rain', 'Rainfall']) {
        fireEvent.change(screen.getByLabelText('First step'), { target: { value } })
        expect(puts()).toHaveLength(0)
      }
      fireEvent.change(screen.getByLabelText('Second step'), { target: { value: 'Reservoirs' } })
      fireEvent.change(screen.getByLabelText('Third step'), { target: { value: 'Irrigation' } })
      // Scene edits that only suggest/structure the sketch are local too.
      fireEvent.click(screen.getByRole('button', { name: 'Add node' }))
      fireEvent.change(screen.getByLabelText('Extra node 1'), { target: { value: 'Evidence' } })
      fireEvent.click(screen.getByRole('button', { name: 'Add connection' }))
      fireEvent.click(screen.getByRole('button', { name: 'Draw strokes' }))
      const svg = screen.getByRole('group', { name: /flowchart/i })
      fireEvent.pointerDown(svg, { clientX: 10, clientY: 12 })
      fireEvent.pointerMove(svg, { clientX: 40, clientY: 30 })
      fireEvent.pointerUp(svg)
      expect(puts()).toHaveLength(0)
      expect(calls).toHaveLength(0)

      fireEvent.click(screen.getByRole('button', { name: 'Save sketch' }))
      expect(await screen.findByText(/sketch saved for this template/i)).toBeVisible()
      expect(puts()).toHaveLength(1)
      expect(calls).toHaveLength(1)
      const [, path, body] = puts()[0] as [
        string,
        string,
        { scene: { nodes: { label: string }[] } }
      ]
      expect(path).toBe('/mains/diagram-sketches/flowchart')
      expect(body.scene.nodes.map((n) => n.label)).toEqual(
        expect.arrayContaining(['Rainfall', 'Reservoirs', 'Irrigation', 'Evidence'])
      )

      // Editing after a save does not autosave either; the count stays at one.
      fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Monsoon' } })
      expect(puts()).toHaveLength(1)
      expect(calls).toHaveLength(1)
    } finally {
      restore()
    }
  })

  it('loads and deletes a saved sketch only on explicit clicks', async () => {
    const saved = {
      template: 'flowchart',
      revision: 3,
      updated_at: 'now',
      scene: {
        nodes: [{ id: 't0', label: 'Saved cause', x: 78, y: 105 }],
        edges: [],
        strokes: []
      }
    }
    const { api, restore } = mockBridge((method) => (method === 'GET' ? saved : null))
    try {
      render(<DiagramTrainer />)
      fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
      expect(api).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Load saved sketch' }))
      expect(await screen.findByText(/saved sketch loaded/i)).toBeVisible()
      expect(screen.getByLabelText('First step')).toHaveValue('Saved cause')
      fireEvent.click(screen.getByRole('button', { name: 'Delete saved sketch' }))
      expect(await screen.findByText(/saved sketch deleted/i)).toBeVisible()
      expect(api).toHaveBeenLastCalledWith({
        method: 'DELETE',
        path: '/mains/diagram-sketches/flowchart',
        body: { revision: 3 }
      })
    } finally {
      restore()
    }
  })

  it('keeps the sketch on screen when saving fails and blocks saving a timed sketch', async () => {
    const { restore } = mockBridge(() => {
      throw new Error('down')
    })
    try {
      render(<DiagramTrainer />)
      fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
      fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'Keep me' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save sketch' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not be saved/i)
      expect(screen.getByLabelText('First step')).toHaveValue('Keep me')
      fireEvent.click(screen.getByRole('button', { name: 'Start timed sketch' }))
      expect(screen.getByRole('button', { name: 'Save sketch' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Add node' })).toBeEnabled()
      fireEvent.click(screen.getByRole('button', { name: 'Finish sketch' }))
      expect(screen.getByRole('button', { name: 'Add node' })).toBeDisabled()
    } finally {
      restore()
    }
  })
})

it('moves a focused node with arrow keys', () => {
  render(<DiagramTrainer />)
  fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  const node = screen.getByRole('button', { name: /move first step node with arrow keys/i })
  const rect = node.querySelector('rect')
  const before = Number(rect?.getAttribute('x'))
  fireEvent.keyDown(node, { key: 'ArrowRight' })
  expect(Number(node.querySelector('rect')?.getAttribute('x'))).toBe(before + 5)
  fireEvent.keyDown(node, { key: 'ArrowDown', shiftKey: true })
  expect(Number(node.querySelector('rect')?.getAttribute('y'))).toBeGreaterThan(0)
})

it('localizes diagram controls across EN-HI-EN without changing SVG label geometry or implicit scene writes', async () => {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => ({
    status: 200,
    body: {
      template: 'flowchart',
      revision: 1,
      scene: (req.body as { scene: unknown }).scene,
      updated_at: 'now'
    }
  }))
  const old = Object.getOwnPropertyDescriptor(window, 'jarvis')
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const mounted = render(
    <LocaleProvider locale="en">
      <DiagramTrainer />
    </LocaleProvider>
  )
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
    fireEvent.change(screen.getByLabelText('First step'), { target: { value: 'My निजी label' } })
    const svg = screen.getByRole('group', { name: /My निजी label/ })
    const geometry = (): unknown[] =>
      [...svg.querySelectorAll('rect,line,polyline,text')].map((el) => ({
        tag: el.tagName,
        text: el.textContent,
        attrs: [...el.attributes].map((a) => [a.name, a.value])
      }))
    const before = geometry()
    mounted.rerender(
      <LocaleProvider locale="hi">
        <DiagramTrainer />
      </LocaleProvider>
    )
    expect(screen.getByLabelText('पहला चरण')).toHaveValue('My निजी label')
    expect(screen.getByRole('heading', { name: 'प्रवाह आरेख' })).toBeVisible()
    expect(screen.getByRole('group', { name: /My निजी label/ })).toBe(svg)
    expect(geometry()).toEqual(before)
    expect(api).not.toHaveBeenCalled()
    const moving = screen.getByRole('button', { name: 'पहला चरण नोड को तीर कुंजियों से खिसकाएँ' })
    fireEvent.keyDown(moving, { key: 'ArrowRight' })
    expect(moving.querySelector('text')).toHaveAttribute('x', '83')
    fireEvent.click(screen.getByRole('button', { name: 'स्केच सहेजें' }))
    await screen.findByText('इस टेम्पलेट का स्केच सहेजा गया।')
    expect(api).toHaveBeenCalledExactlyOnceWith({
      method: 'PUT',
      path: '/mains/diagram-sketches/flowchart',
      body: {
        revision: null,
        scene: {
          nodes: [
            { id: 't0', label: 'My निजी label', x: 83, y: 105 },
            { id: 't1', label: 'Mechanism', x: 230, y: 105 },
            { id: 't2', label: 'Outcome', x: 382, y: 105 }
          ],
          edges: [
            { from_node: 't0', to_node: 't1' },
            { from_node: 't1', to_node: 't2' }
          ],
          strokes: []
        }
      }
    })
    const savedGeometry = geometry()
    mounted.rerender(
      <LocaleProvider locale="en">
        <DiagramTrainer />
      </LocaleProvider>
    )
    expect(screen.getByLabelText('First step')).toHaveValue('My निजी label')
    expect(geometry()).toEqual(savedGeometry)
    expect(screen.getByText('Sketch saved for this template.')).toBeVisible()
    expect(api).toHaveBeenCalledTimes(1)
  } finally {
    mounted.unmount()
    if (old) Object.defineProperty(window, 'jarvis', old)
    else Reflect.deleteProperty(window, 'jarvis')
  }
})
