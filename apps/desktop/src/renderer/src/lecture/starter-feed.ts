import type { PlayerResult } from '@jarvis/shared'

export type StarterItem = {
  videoId: string
  title: string
  channel: string
  duration: string
  topic: string
}

/** Starter topics searched on YouTube's own results page: no API key, no allowed channel, no plan. */
export const STARTERS: [string, string][] = [
  ['Polity', 'Indian Polity UPSC lecture'],
  ['Modern History', 'Modern History India UPSC lecture'],
  ['Geography', 'Geography UPSC lecture'],
  ['Economy', 'Indian Economy UPSC lecture'],
  ['Environment', 'Environment and Ecology UPSC lecture'],
  ['Current affairs', 'UPSC current affairs today'],
  ['Motivation', 'UPSC motivation topper strategy']
]

/** The mixed feed on open: a few topics are enough to fill the grid without a long wait. */
export const HOME_TOPICS = STARTERS.filter(([name]) =>
  ['Polity', 'Modern History', 'Economy', 'Motivation'].includes(name)
)

// Distracting or irrelevant, whatever else the title claims. Checked before relevance,
// so "UPSC topper comedy roast" never slips in on the strength of "UPSC".
const JUNK =
  /\b(prank|comedy|funny|roast|vlog|gaming|gameplay|movie|trailer|song|dance|reaction|viral|gossip|celebrity|cricket|football|bollywood|meme|challenge|unbox\w*|giveaway|lifestyle|asmr|horoscope|astrology)\b|day in (the|my) life|#shorts?\b/i

// A title plainly about UPSC study or study motivation. The search query already
// narrows YouTube's answers; this keeps only what names the study itself.
const STUDY =
  /\b(upsc|ias|prelims|mains|ncert|laxmikanth|polity|constitution|fundamental rights|parliament|judiciary|federalism|panchayat|modern history|freedom struggle|independence movement|geography|monsoon|climate|economy|inflation|fiscal|monetary|budget|environment|ecology|biodiversity|current affairs|editorial|answer writing|essay|ethics|optional|current issue|motivation|topper|strategy|study plan|consistency|discipline|revision|syllabus|lecture|class)\b/i

/** "12:34" or "1:02:03" to seconds; anything else is unknown, not zero. */
export function durationSeconds(duration: string | undefined): number | null {
  const parts = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(duration?.trim() ?? '')
  if (!parts) return null
  return parts[3] === undefined
    ? Number(parts[1]) * 60 + Number(parts[2])
    : Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3])
}

/**
 * The deterministic relevance check for the no-key feed: study/motivation
 * titles only, no junk, and nothing Shorts-length while the owner's Shorts
 * setting is off. When the Antigravity brain is switched on, one batched
 * `lecture_task` (POST /lectures/relevance) gets the final say over what this
 * keeps; with the brain off or unreachable this check alone decides, plainly,
 * and no other AI is used instead. Opening a kept video still re-checks its
 * real length in the player.
 */
export function keepStarter(
  results: PlayerResult[],
  topic: string,
  shortsOn: boolean
): StarterItem[] {
  const kept: StarterItem[] = []
  const seen = new Set<string>()
  for (const item of results) {
    const title = item.title.trim()
    if (!/^[A-Za-z0-9_-]{11}$/.test(item.videoId) || seen.has(item.videoId)) continue
    if (!title || JUNK.test(title) || !STUDY.test(title)) continue
    seen.add(item.videoId)
    const seconds = durationSeconds(item.duration)
    if (!shortsOn && seconds !== null && seconds <= 180) continue
    kept.push({
      videoId: item.videoId,
      title,
      channel: item.channel?.trim() ?? '',
      duration: item.duration?.trim() ?? '',
      topic
    })
  }
  return kept
}

/** One grid from several topics: first sighting wins, topics take turns so none fills it alone. */
export function mixStarter(groups: StarterItem[][], limit = 18): StarterItem[] {
  const seen = new Set<string>()
  const mixed: StarterItem[] = []
  for (let round = 0; mixed.length < limit; round++) {
    let added = false
    for (const group of groups) {
      const item = group[round]
      if (!item || seen.has(item.videoId)) continue
      seen.add(item.videoId)
      mixed.push(item)
      added = true
      if (mixed.length === limit) break
    }
    if (!added) break
  }
  return mixed
}
