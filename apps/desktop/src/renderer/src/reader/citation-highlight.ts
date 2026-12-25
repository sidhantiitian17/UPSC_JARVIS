/** The text layer may differ from the PDFium index. Never translate index offsets into geometry. */
export type CitationRect = { left: number; top: number; width: number; height: number }

type Unit = { node: Text | null; start: number; end: number; hidden: boolean }
const MAX_PAGE_UNITS = 250_000
const MAX_FRAGMENTS = 512
const wordCharacter = (value: string): boolean => /[\p{L}\p{N}\p{M}_]/u.test(value)
const isSpace = (value: string): boolean => /\s/u.test(value)

function concealed(node: Node): boolean {
  return !!(node instanceof Element ? node : node.parentElement)?.closest(
    '[hidden], [aria-hidden="true"]'
  )
}

function visibleTextParent(node: Text, root: HTMLElement): boolean {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = parent.ownerDocument.defaultView?.getComputedStyle(parent)
    if (
      style?.display === 'none' ||
      style?.visibility === 'hidden' ||
      style?.visibility === 'collapse' ||
      style?.opacity === '0'
    )
      return false
    if (parent === root) return true
  }
  return false
}

type TextRanges = { anchor: Range[]; selected: Range[] }

function findCitationRanges(
  root: HTMLElement,
  quote: string,
  selectedQuote?: string
): TextRanges | null {
  if (!root.isConnected || typeof quote !== 'string' || quote.length > 1800) return null
  const target = quote.replace(/\s+/gu, ' ').trim()
  if (!target) return null
  let text = ''
  let rawUnits = 0
  const units: Unit[] = []
  function appendSpace(hidden: boolean): void {
    if (!text.endsWith(' ')) {
      text += ' '
      units.push({ node: null, start: 0, end: 0, hidden })
    } else if (hidden) {
      units[units.length - 1].hidden = true
    }
  }
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  )
  for (let item = walker.nextNode(); item; item = walker.nextNode()) {
    if (item instanceof Element) {
      if (item.tagName === 'BR') appendSpace(concealed(item))
      continue
    }
    if (!(item instanceof Text)) continue
    const hidden = concealed(item)
    const raw = item.data
    rawUnits += raw.length
    if (rawUnits > MAX_PAGE_UNITS) return null
    let offset = 0
    for (const char of raw) {
      const end = offset + char.length
      if (isSpace(char)) appendSpace(hidden)
      else {
        text += char
        // A DOM Range offset uses UTF-16 code units, not Unicode code points.
        for (let index = offset; index < end; index++)
          units.push({ node: item, start: offset, end, hidden })
      }
      offset = end
    }
  }
  function uniqueSpan(needle: string): [number, number] | null {
    const start = text.indexOf(needle)
    if (start < 0 || text.indexOf(needle, start + 1) !== -1) return null
    const end = start + needle.length
    const before = Array.from(text.slice(Math.max(0, start - 2), start)).at(-1) ?? ''
    const after = Array.from(text.slice(end, end + 2))[0] ?? ''
    if (
      (wordCharacter(Array.from(needle)[0]) && wordCharacter(before)) ||
      (wordCharacter(Array.from(needle).at(-1) ?? '') && wordCharacter(after))
    )
      return null
    return [start, end]
  }

  function rangesFor([start, end]: [number, number]): Range[] | null {
    const fragments: Unit[] = []
    for (const unit of units.slice(start, end)) {
      if (unit.hidden) return null
      if (!unit.node) continue
      const last = fragments.at(-1)
      if (last?.node === unit.node) last.end = unit.end
      else fragments.push({ ...unit })
    }
    if (!fragments.length || fragments.length > MAX_FRAGMENTS) return null
    const ranges: Range[] = []
    for (const fragment of fragments) {
      if (!fragment.node || !visibleTextParent(fragment.node, root)) return null
      const range = root.ownerDocument.createRange()
      range.setStart(fragment.node, fragment.start)
      range.setEnd(fragment.node, fragment.end)
      ranges.push(range)
    }
    return ranges
  }

  const sourceSpan = uniqueSpan(target)
  const anchor = sourceSpan && rangesFor(sourceSpan)
  if (!anchor || !sourceSpan) return null
  if (selectedQuote === undefined || selectedQuote === quote) return { anchor, selected: anchor }
  // A unique sentence elsewhere is not evidence that the indexed paragraph rendered.
  if (
    typeof selectedQuote !== 'string' ||
    selectedQuote.length > 1800 ||
    !quote.includes(selectedQuote)
  )
    return null
  const needle = selectedQuote.replace(/\s+/gu, ' ').trim()
  const subspan = needle && uniqueSpan(needle)
  if (!subspan || subspan[0] < sourceSpan[0] || subspan[1] > sourceSpan[1]) return null
  const selected = rangesFor(subspan)
  return selected && { anchor, selected }
}

/** Find the unique quote in actual text nodes, optionally narrowed inside its exact paragraph. */
export function findUniqueTextRanges(
  root: HTMLElement,
  quote: string,
  selectedQuote?: string
): Range[] | null {
  return findCitationRanges(root, quote, selectedQuote)?.selected ?? null
}

/** Conservative local layout screen; not a reading-order or glyph-alignment proof. */
function plausiblyAdjacent(previous: CitationRect, next: CitationRect): boolean {
  const height = Math.max(previous.height, next.height)
  const dy = next.top + next.height / 2 - (previous.top + previous.height / 2)
  const sameLine = Math.abs(dy) <= height / 2
  const previousRight = previous.left + previous.width
  if (sameLine) {
    // Short spaces/kerning are normal; widely separated columns, or duplicate
    // and reversed overlapping ranges, are not trustworthy continuations.
    return next.left >= previousRight - height && next.left <= previousRight + 4 * height
  }
  // Adjacent lines in the same local block should descend modestly and overlap
  // horizontally (with a small indent allowance). Irregular layouts abstain.
  return (
    dy > 0 &&
    dy <= 3 * height &&
    next.left <= previousRight + 4 * height &&
    next.left + next.width >= previous.left - 4 * height
  )
}

/** Derive display overlays only from actual browser layout. Missing/invalid rects abstain. */
export function measuredCitationRects(
  root: HTMLElement,
  stage: HTMLElement,
  quote: string,
  selectedQuote?: string
): CitationRect[] | null {
  if (!stage.isConnected || !stage.contains(root)) return null
  // Only unrotated page layers with no transformed page container are currently proven.
  if (root.dataset.mainRotation !== undefined && root.dataset.mainRotation !== '0') return null
  for (let parent: HTMLElement | null = stage; parent; parent = parent.parentElement) {
    const style = parent.ownerDocument.defaultView?.getComputedStyle(parent)
    if (
      style &&
      [style.transform, style.scale, style.rotate, style.translate].some(
        (value) => value && value !== 'none'
      )
    )
      return null
  }
  const ranges = findCitationRanges(root, quote, selectedQuote)
  if (!ranges) return null
  const page = stage.getBoundingClientRect()
  if (
    ![page.left, page.top, page.right, page.bottom, page.width, page.height].every(
      Number.isFinite
    ) ||
    !(page.width > 0 && page.height > 0)
  )
    return null
  function measure(items: Range[]): CitationRect[] | null {
    const rectangles: CitationRect[] = []
    for (const range of items) {
      const measured = Array.from(range.getClientRects())
      if (!measured.length) return null
      for (const rect of measured) {
        if (
          ![rect.left, rect.top, rect.right, rect.bottom, rect.width, rect.height].every(
            Number.isFinite
          ) ||
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.left < page.left ||
          rect.top < page.top ||
          rect.right > page.right ||
          rect.bottom > page.bottom
        )
          return null
        const next = {
          left: rect.left - page.left,
          top: rect.top - page.top,
          width: rect.width,
          height: rect.height
        }
        const previous = rectangles.at(-1)
        if (previous && !plausiblyAdjacent(previous, next)) return null
        rectangles.push(next)
        if (rectangles.length > MAX_FRAGMENTS) return null
      }
    }
    return rectangles.length ? rectangles : null
  }
  try {
    const contextual = measure(ranges.anchor)
    if (!contextual) return null
    return ranges.selected === ranges.anchor ? contextual : measure(ranges.selected)
  } catch {
    return null
  }
}
