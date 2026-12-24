export function paperKind(paper: string): string {
  return /csat|(?:^|[^a-z0-9])(?:ii|2)$|gs2$/i.test(paper) ? 'CSAT' : 'GS'
}

export function keyFor(q: { status: string; answer: string | null }): string {
  return q.status === 'verified' && /^[a-d]$/i.test(q.answer ?? '')
    ? q.answer!.toLowerCase() : ''
}

export function matches(paths: string[][], filters: string[]): boolean {
  return !filters.some(Boolean) ||
    paths.some(path => filters.every((value, i) => !value || path[i] === value))
}

export function sample<T>(rows: T[]): T[] {
  const copy = rows.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = copy[i]
    copy[i] = copy[j]
    copy[j] = temp
  }
  return copy.slice(0, 15)
}
