import type { CitationRect } from './citation-highlight'

/**
 * Finds selected words again in the PDF.js text layer. Spaces, ligatures and line-end hyphens differ
 * between PDF.js and the index, so they are ignored on both sides: `fold` in
 * `apps/sidecar/src/jarvis/library/highlights.py` is the twin of `keep` below. Change them together.
 */
export const MAX_QUOTE = 4000
const IGNORED = /[\s\p{Cc}\p{Cf}\-\u2010\u2011\ufffe]/u

const keep = (raw: string): string[] =>
  Array.from(raw.normalize('NFKC')).filter((char) => !IGNORED.test(char))

type Unit = { node: Text; start: number; end: number }
type Layer = { text: string; units: Unit[] }

function readLayer(root: HTMLElement): Layer {
  const units: Unit[] = []
  let text = ''
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    let offset = 0
    for (const raw of node.data) {
      const unit = { node, start: offset, end: offset + raw.length }
      for (const char of keep(raw)) {
        text += char
        for (let i = 0; i < char.length; i++) units.push(unit)
      }
      offset = unit.end
    }
  }
  return { text, units }
}

export type PickedText = { quote: string; occurrence: number }

/** The selected words and which of their occurrences on the page they are, counted from 0. */
export function pickText(root: HTMLElement, range: Range): PickedText | null {
  if (range.collapsed || !root.isConnected || !range.intersectsNode(root)) return null
  const { text, units } = readLayer(root)
  const inside = (unit: Unit): boolean =>
    range.intersectsNode(unit.node) &&
    range.isPointInRange(unit.node, unit.start) &&
    range.isPointInRange(unit.node, unit.end)
  const first = units.findIndex(inside)
  if (first < 0) return null
  let last = first
  while (last + 1 < units.length && inside(units[last + 1])) last++
  const words = text.slice(first, last + 1)
  let occurrence = 0
  for (let at = text.indexOf(words); at >= 0 && at < first; at = text.indexOf(words, at + 1))
    occurrence++
  let quote = ''
  let previous: Unit | null = null
  for (const unit of units.slice(first, last + 1)) {
    if (unit === previous) continue
    if (previous && (previous.node !== unit.node || previous.end !== unit.start)) quote += ' '
    quote += unit.node.data.slice(unit.start, unit.end)
    previous = unit
  }
  return { quote, occurrence }
}

/** The text nodes' pieces that show the nth occurrence of these words, or none. */
export function findMark(root: HTMLElement, { quote, occurrence }: PickedText): Range[] {
  const words = Array.from(quote).flatMap(keep).join('')
  if (!words || !root.isConnected) return []
  const { text, units } = readLayer(root)
  let at = text.indexOf(words)
  for (let n = 0; at >= 0 && n < occurrence; n++) at = text.indexOf(words, at + 1)
  if (at < 0) return []
  const ranges: Range[] = []
  for (const unit of units.slice(at, at + words.length)) {
    const last = ranges.at(-1)
    if (last?.startContainer === unit.node) last.setEnd(unit.node, unit.end)
    else {
      const range = root.ownerDocument.createRange()
      range.setStart(unit.node, unit.start)
      range.setEnd(unit.node, unit.end)
      ranges.push(range)
    }
  }
  return ranges
}

/** Where the words are drawn, measured from the laid-out text and relative to the page. */
export function markRects(root: HTMLElement, stage: HTMLElement, mark: PickedText): CitationRect[] {
  const page = stage.getBoundingClientRect()
  return findMark(root, mark).flatMap((range) =>
    Array.from(range.getClientRects?.() ?? [])
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => ({
        left: rect.left - page.left,
        top: rect.top - page.top,
        width: rect.width,
        height: rect.height
      }))
  )
}
