import { afterEach, describe, expect, it } from 'vitest'
import { findMark, markRects, pickText } from './text-marks'

afterEach(() => document.body.replaceChildren())

function layer(...lines: string[]): HTMLElement {
  const root = document.createElement('div')
  for (const line of lines) {
    const span = document.createElement('span')
    span.textContent = line
    root.append(span, document.createElement('br'))
  }
  document.body.append(root)
  return root
}

function select(from: Node, start: number, to: Node, end: number): Range {
  const range = document.createRange()
  range.setStart(from, start)
  range.setEnd(to, end)
  return range
}

const text = (root: HTMLElement, line: number): Text =>
  root.querySelectorAll('span')[line].firstChild as Text

describe('text marks', () => {
  it('picks words across lines and finds the same place again', () => {
    const root = layer('The river council met.', 'The river council voted')
    const picked = pickText(root, select(text(root, 0), 18, text(root, 1), 9))!
    expect(picked).toEqual({ quote: 'met. The river', occurrence: 0 })
    expect(findMark(root, picked).map(String)).toEqual(['met.', 'The river'])
  })

  it('tells a repeated phrase apart', () => {
    const root = layer('The river council met.', 'The river council voted')
    const picked = pickText(root, select(text(root, 1), 4, text(root, 1), 17))!
    expect(picked).toEqual({ quote: 'river council', occurrence: 1 })
    expect(findMark(root, picked)[0].startContainer).toBe(text(root, 1))
    expect(findMark(root, { ...picked, occurrence: 2 })).toEqual([])
  })

  it('matches the index, which has other spaces, ligatures and line-end hyphens', () => {
    const root = layer('seven pur-', 'ple e\ufb03cient tokens')
    const found = findMark(root, { quote: 'purple\ufffe\nefficient', occurrence: 0 })
    expect(found.map(String)).toEqual(['pur', 'ple e\ufb03cient'])
  })

  it('ignores a selection outside the page and one of spaces only', () => {
    const root = layer('a   b')
    const other = layer('outside')
    expect(pickText(root, select(text(other, 0), 0, text(other, 0), 3))).toBeNull()
    expect(pickText(root, select(text(root, 0), 1, text(root, 0), 3))).toBeNull()
    expect(findMark(root, { quote: ' - ', occurrence: 0 })).toEqual([])
  })

  it('keeps only the part of a selection that is on the page', () => {
    const root = layer('first words')
    const other = layer('outside')
    const picked = pickText(root, select(text(root, 0), 6, text(other, 0), 7))
    expect(picked).toEqual({ quote: 'words', occurrence: 0 })
  })

  it('measures relative to the page', () => {
    const root = layer('first words')
    root.getBoundingClientRect = () => new DOMRect(100, 50, 600, 800)
    Range.prototype.getClientRects = () =>
      [new DOMRect(110, 70, 40, 12), new DOMRect(0, 0, 0, 0)] as unknown as DOMRectList
    expect(markRects(root, root, { quote: 'words', occurrence: 0 })).toEqual([
      { left: 10, top: 20, width: 40, height: 12 }
    ])
    delete (Range.prototype as Partial<Range>).getClientRects
  })
})
