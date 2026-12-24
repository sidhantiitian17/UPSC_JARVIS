export type PracticeLine = { id: number; text: string }
export type CorrectionBlock = { machine: string[]; corrected: PracticeLine[] }
export type CorrectionDiff = {
  status: 'changed' | 'unchanged' | 'bounds'
  blocks: CorrectionBlock[]
}

const MAX_TEXT = 16000
const MAX_LINES = 256
const MAX_CHANGED_LINES = 64
const MAX_LINE = 300
export const MAX_PRACTICE_LINES = 12
const bounds = (): CorrectionDiff => ({ status: 'bounds', blocks: [] })
const linesOf = (text: string): string[] => (text ? text.replace(/\r\n?/g, '\n').split('\n') : [])

/**
 * Bounded, exact line comparison. LCS ties remove first, so repeated lines
 * are deterministic without claiming handwriting token alignment. No fuzzy
 * token matching or normalization except portable line endings.
 */
export function correctionDiff(machine: string, corrected: string): CorrectionDiff {
  if (machine.length > MAX_TEXT || corrected.length > MAX_TEXT) return bounds()
  const before = linesOf(machine)
  const after = linesOf(corrected)
  if (before.length > MAX_LINES || after.length > MAX_LINES) return bounds()
  const width = after.length + 1
  const lcs = new Uint16Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        before[i] === after[j]
          ? 1 + lcs[(i + 1) * width + j + 1]
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1])
    }
  }
  let i = 0
  let j = 0
  let changed = 0
  let block: CorrectionBlock | null = null
  const blocks: CorrectionBlock[] = []
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      block = null
      i++
      j++
      continue
    }
    if (!block) {
      block = { machine: [], corrected: [] }
      blocks.push(block)
    }
    if (++changed > MAX_CHANGED_LINES) return bounds()
    if (
      i < before.length &&
      (j === after.length || lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])
    ) {
      const line = before[i++]
      if (line.length > MAX_LINE) return bounds()
      block.machine.push(line)
    } else {
      const line = after[j]
      if (line.length > MAX_LINE) return bounds()
      block.corrected.push({ id: j, text: line })
      j++
    }
  }
  return { status: blocks.length ? 'changed' : 'unchanged', blocks }
}

/** Only explicitly selected, nonempty corrected lines, in corrected-text order. */
export function practiceSheet(diff: CorrectionDiff, selected: number[]): string | null {
  if (diff.status !== 'changed' || selected.length < 1 || selected.length > MAX_PRACTICE_LINES)
    return null
  const ids = new Set(selected)
  if (ids.size !== selected.length || selected.some((id) => !Number.isSafeInteger(id) || id < 0))
    return null
  const practice = diff.blocks
    .flatMap((block) => block.corrected)
    .filter((line) => ids.has(line.id))
  if (
    practice.length !== selected.length ||
    new Set(practice.map((line) => line.id)).size !== practice.length ||
    practice.some((line) => !line.text.trim() || line.text.length > MAX_LINE)
  )
    return null
  return [
    'Correction practice — selected owner-reviewed text',
    'Write each selected line by hand. Text differences, not a handwriting assessment.',
    ...practice.map(
      (line, index) =>
        `${index + 1}. ${line.text}\n\nCopy: ________________________________________\n\nCopy: ________________________________________`
    )
  ].join('\n\n')
}
