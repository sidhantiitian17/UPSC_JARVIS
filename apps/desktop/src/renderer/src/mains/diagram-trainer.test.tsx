import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiagramTrainer } from './diagram-trainer'

it('offers four accessible distinct original templates and explains their uses', () => {
  render(<DiagramTrainer />)
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  const selector = screen.getByLabelText('Diagram template')
  expect(screen.getByRole('img', { name: /flowchart/i })).toBeVisible()
  expect(screen.getByText(/sequence of causes or steps/i)).toBeVisible()
  for (const [value, name] of [
    ['hub', /hub-and-spoke/i],
    ['comparison', /comparison/i],
    ['timeline', /timeline/i]
  ] as const) {
    fireEvent.change(selector, { target: { value } })
    expect(screen.getByRole('img', { name })).toBeVisible()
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
    expect(screen.getByRole('img', { name: /my private label/i })).toBeVisible()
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
  const diagram = screen.getByRole('img', { name: /Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢Ｗ漢/ })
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
    expect(screen.getByRole('img', { name: /urban trees/i })).toBeVisible()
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
  render(<DiagramTrainer />)
  fireEvent.click(screen.getByRole('button', { name: 'Diagram trainer' }))
  fireEvent.change(screen.getByLabelText(/what must the diagram show/i), {
    target: { value: 'dimensions' }
  })
  expect(screen.getByText(/suggested: hub-and-spoke/i)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Suggest diagram' }))
  expect(screen.getByRole('img', { name: /hub-and-spoke/i })).toBeVisible()
  expect(screen.getByText(/nothing is saved automatically/i)).toBeVisible()
})
