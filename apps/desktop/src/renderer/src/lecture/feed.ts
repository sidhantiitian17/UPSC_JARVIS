export type Lecture = { id: string; title: string; topic: string }
export const FEED_KEY = 'jarvis.owner-lecture-feed.v1'
export const MAX_LECTURES = 50
const validId = /^[A-Za-z0-9_-]{11}$/
const validText = (value: unknown, length: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= length

export function candidate(
  url: string,
  title: string,
  topic: string,
  topics: Set<string>
): Lecture | null {
  try {
    const value = new URL(url.trim())
    const ids = value.searchParams.getAll('v')
    if (
      value.protocol !== 'https:' ||
      !['www.youtube.com', 'youtube.com'].includes(value.hostname) ||
      value.port ||
      value.username ||
      value.password ||
      value.pathname !== '/watch' ||
      ids.length !== 1 ||
      !validId.test(ids[0]) ||
      !validText(title.trim(), 180) ||
      !topics.has(topic) ||
      !validText(topic, 200)
    )
      return null
    return { id: ids[0], title: title.trim(), topic }
  } catch {
    return null
  }
}

export function parseFeed(raw: string | null): Lecture[] {
  if (!raw || raw.length > 50_000) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const result = new Map<string, Lecture>()
    for (const value of parsed.slice(0, MAX_LECTURES)) {
      if (
        value &&
        typeof value.id === 'string' &&
        validId.test(value.id) &&
        validText(value.title, 180) &&
        validText(value.topic, 200) &&
        !result.has(value.id)
      )
        result.set(value.id, { id: value.id, title: value.title.trim(), topic: value.topic })
    }
    return [...result.values()]
  } catch {
    return []
  }
}

export function rank(
  records: Lecture[],
  context: {
    current: string
    due: Set<string>
    coverage: Map<string, number | null>
  }
): { record: Lecture; reasons: string[] }[] {
  return records
    .map((record) => {
      let score = 0
      const reasons: string[] = []
      if (record.topic === context.current) {
        score += 100
        reasons.push('Current study topic')
      }
      if (context.due.has(record.topic)) {
        score += 40
        reasons.push('Due revision in this subject')
      }
      const coverage = context.coverage.get(record.topic)
      if (
        typeof coverage === 'number' &&
        Number.isFinite(coverage) &&
        coverage >= 0 &&
        coverage < 60
      ) {
        score += 20
        reasons.push(`Verified coverage ${Math.round(coverage)}% (not mastery)`)
      }
      return { record, score, reasons: reasons.length ? reasons : ['Owner-saved lecture'] }
    })
    .sort((a, b) => b.score - a.score || a.record.id.localeCompare(b.record.id))
    .map(({ record, reasons }) => ({ record, reasons }))
}

export function watchUrl(id: string): string {
  if (!validId.test(id)) throw new Error('Invalid local video ID')
  return `https://www.youtube.com/watch?v=${id}`
}
