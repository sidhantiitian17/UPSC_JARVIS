import { afterEach, expect, it, vi } from 'vitest'
import { findUniqueTextRanges, measuredCitationRects } from './citation-highlight'

afterEach(() => vi.restoreAllMocks())

const layer = (html: string): HTMLElement => {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  return root
}

it('maps only the unique quote across actual PDF text spans and explicit line break', () => {
  const root = layer('<span>Before target</span><br><span>  passage after</span>')
  const ranges = findUniqueTextRanges(root, 'target\npassage')
  expect(ranges?.map((r) => r.toString())).toEqual(['target', 'passage'])
  expect(ranges?.[0].startContainer).toBe(root.children[0].firstChild)
  expect(ranges?.[0].startOffset).toBe(7)
  expect(ranges?.[1].startOffset).toBe(2)
  root.remove()
})

it.each([
  ['<span>target passage</span><br><span>target passage</span>', 'target passage'],
  ['<span>Target passage</span>', 'target passage'],
  ['<span>one</span><span>two</span>', 'one two'],
  ['<span aria-hidden="true">target passage</span>', 'target passage'],
  ['<span>target</span><span hidden> </span><span>passage</span>', 'target passage'],
  ['<span>concatenate</span>', 'cat'],
  ['<span>target passage</span>', '   ']
])('abstains for ambiguous, altered, fabricated, hidden or empty matches', (html, quote) => {
  const root = layer(html)
  expect(findUniqueTextRanges(root, quote)).toBeNull()
  root.remove()
})

it('uses measured per-text Range geometry only, rejecting missing or outside-page fragments', () => {
  const stage = layer('<div><span>target</span><br><span> passage</span></div>')
  const root = stage.firstElementChild as HTMLElement
  const box = (x: number, y: number, width: number, height: number): DOMRect =>
    new DOMRect(x, y, width, height)
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(box(10, 20, 300, 400))
  const measure = vi
    .fn()
    .mockReturnValueOnce([box(20, 30, 40, 10)])
    .mockReturnValueOnce([box(35, 50, 50, 10)])
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: measure
  })
  try {
    expect(measuredCitationRects(root, stage, 'target passage')).toEqual([
      { left: 10, top: 10, width: 40, height: 10 },
      { left: 25, top: 30, width: 50, height: 10 }
    ])
    measure
      .mockReset()
      .mockReturnValueOnce([box(20, 30, 40, 10)])
      .mockReturnValueOnce([])
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
    // A textual match spanning separate columns or distant paragraphs is
    // not reliable visual adjacency, even when both rects are on the page.
    measure
      .mockReset()
      .mockReturnValueOnce([box(20, 30, 40, 10)])
      .mockReturnValueOnce([box(200, 30, 50, 10)])
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
    measure
      .mockReset()
      .mockReturnValueOnce([box(20, 30, 40, 10)])
      .mockReturnValueOnce([box(20, 200, 50, 10)])
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
    measure
      .mockReset()
      .mockReturnValueOnce([box(20, 30, 40, 10)])
      .mockReturnValueOnce([box(65, 30, 50, 10)])
    expect(measuredCitationRects(root, stage, 'target passage')).toHaveLength(2)
    measure.mockReset().mockReturnValue([box(305, 50, 50, 10)])
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
    root.dataset.mainRotation = '90'
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
    root.dataset.mainRotation = '0'
    stage.style.transform = 'scale(2)'
    expect(measuredCitationRects(root, stage, 'target passage')).toBeNull()
  } finally {
    // jsdom does not provide layout geometry, restore its original shape.
    delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects
    stage.remove()
  }
  expect(window.getSelection()?.rangeCount).toBe(0)
})

it('narrows the unique paragraph to only the selected words', () => {
  const root = layer('<span>First sentence.</span><br><span>Only these words.</span>')
  try {
    const ranges = findUniqueTextRanges(root, 'First sentence. Only these words.', 'these words')
    expect(ranges?.map((range) => range.toString())).toEqual(['these words'])
  } finally {
    root.remove()
  }
})

it.each([
  ['Only these words.', 'First sentence. Only these words.', 'these words'],
  [
    'First sentence. Only these words. Only these words.',
    'First sentence. Only these words.',
    'these words'
  ],
  ['First sentence. Only these words.', 'First sentence. Only these words.', 'wrong words']
])(
  'refuses a selection without a unique, matching paragraph and exact selected text',
  (page, quote, selected) => {
    const root = layer('<span></span>')
    try {
      root.firstChild!.textContent = page
      expect(findUniqueTextRanges(root, quote, selected)).toBeNull()
    } finally {
      root.remove()
    }
  }
)
