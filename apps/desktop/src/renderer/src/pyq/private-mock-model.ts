export interface PrivateMockItem {
  question: string
  options: string[]
  answerIndex: number
}

const distinctKey = (text: string): string => text.normalize('NFKC').toLowerCase()
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

export function parsePrivateMock(source: string): PrivateMockItem[] {
  if (source.length > 65_536) throw new Error('Use at most 65,536 characters.')
  let data: unknown
  try {
    data = JSON.parse(source) as unknown
  } catch {
    throw new Error('Paste valid JSON using the example format.')
  }
  if (!Array.isArray(data) || data.length < 1 || data.length > 50) {
    throw new Error('Provide an array of 1 to 50 questions.')
  }
  const seen = new Set<string>()
  return data.map((raw: unknown, index) => {
    const invalid = (reason: string): never => {
      throw new Error(`Question ${index + 1}: ${reason}`)
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return invalid('expected an object.')
    }
    const { question, options, answerIndex } = raw as Record<string, unknown>
    if (Object.keys(raw).length !== 3 || !isText(question, 2000)) {
      return invalid(
        'use question, options and answerIndex only; question limit is 2,000 characters.'
      )
    }
    if (
      !Array.isArray(options) ||
      options.length !== 4 ||
      !options.every((option: unknown) => isText(option, 500))
    ) {
      return invalid('provide four choices, each up to 500 characters.')
    }
    const choices = (options as string[]).map((option) => option.trim())
    if (new Set(choices.map(distinctKey)).size !== 4) return invalid('choices must be distinct.')
    if (
      typeof answerIndex !== 'number' ||
      !Number.isInteger(answerIndex) ||
      answerIndex < 0 ||
      answerIndex > 3
    ) {
      return invalid('answerIndex must be 0, 1, 2 or 3 (A, B, C or D).')
    }
    const key = distinctKey(question.trim())
    if (seen.has(key)) return invalid('duplicate question.')
    seen.add(key)
    return { question: question.trim(), options: choices, answerIndex }
  })
}

export function toCents(source: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(source.trim())
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return cents <= 10_000 ? cents : null
}

export function practiceScore(
  items: readonly PrivateMockItem[],
  answers: readonly (number | null)[],
  award: number,
  penalty: number
): { correct: number; wrong: number; skipped: number; points: number } {
  let correct = 0
  let wrong = 0
  items.forEach((item, index) => {
    const answer = answers[index]
    if (answer == null) return
    if (answer === item.answerIndex) correct++
    else wrong++
  })
  return {
    correct,
    wrong,
    skipped: items.length - correct - wrong,
    points: correct * award - wrong * penalty
  }
}
