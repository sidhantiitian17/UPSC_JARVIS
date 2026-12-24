export const MAX_TURNS = 10
export const ANSWER_LIMIT = 1200
export const SIGNALS = [
  'checked_study',
  'pyq_mistakes',
  'due_reviews',
  'mains_submissions',
  'reviewed_ca'
] as const
export type SignalKind = (typeof SIGNALS)[number]
export type Signal = { kind: SignalKind; count: number }
export type Topic = { id: string; title: string; signals: Signal[] }
export type Context = {
  context_revision: string
  roster_available: boolean
  window_days: 28
  topics: Topic[]
  evidence: { kind: SignalKind; observed: number; mapped: number; unmapped: number }[]
  omitted_topics: number
}
const integer = (v: unknown, min = 0): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min
const visible = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && Array.from(v).length <= max && !/\p{C}/u.test(v)
const known = (v: SignalKind): boolean => SIGNALS.includes(v)
export function validContext(x: Context): boolean {
  return (
    !!x &&
    typeof x.context_revision === 'string' &&
    /^[a-f0-9]{64}$/.test(x.context_revision) &&
    typeof x.roster_available === 'boolean' &&
    x.window_days === 28 &&
    integer(x.omitted_topics) &&
    Array.isArray(x.topics) &&
    x.topics.length <= 12 &&
    (x.roster_available || x.topics.length === 0) &&
    new Set(x.topics.map((t) => t.id)).size === x.topics.length &&
    x.topics.every(
      (t) =>
        visible(t.id, 200) &&
        visible(t.title, 200) &&
        Array.isArray(t.signals) &&
        t.signals.length > 0 &&
        t.signals.length <= SIGNALS.length &&
        new Set(t.signals.map((s) => s.kind)).size === t.signals.length &&
        t.signals.every((s) => known(s.kind) && integer(s.count, 1))
    ) &&
    Array.isArray(x.evidence) &&
    x.evidence.length === SIGNALS.length &&
    new Set(x.evidence.map((e) => e.kind)).size === SIGNALS.length &&
    x.evidence.every(
      (e) =>
        known(e.kind) &&
        integer(e.observed) &&
        integer(e.mapped) &&
        integer(e.unmapped) &&
        e.observed - e.mapped === e.unmapped &&
        (x.roster_available || e.mapped === 0)
    )
  )
}
export type Angle =
  | 'opening'
  | 'example'
  | 'evidence'
  | 'counterargument'
  | 'tradeoff'
  | 'implementation'
  | 'measurement'
  | 'uncertainty'
  | 'comparison'
  | 'summary'
  | 'provider'
export type Question = {
  topic: Topic | null
  angle: Angle
  text: string
  origin: 'scripted' | 'model'
  role?: 'chair' | 'policy' | 'ethics' | 'subject' | 'experience'
}
export type Turn = { question: Question; answer: string }
export type Session = {
  id: string
  revision: number
  contextRevision: string | null
  topics: Topic[]
  turns: Turn[]
  current: Question | null
  finished: boolean
}
const general = 'General public-service practice'
const title = (topic: Topic | null): string => topic?.title ?? general
const normalize = (text: string): string => text.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
export function validAnswer(answer: string): boolean {
  return (
    typeof answer === 'string' &&
    !!answer.trim() &&
    Array.from(answer).length <= ANSWER_LIMIT &&
    !/\p{C}/u.test(answer.replace(/[\n\t\r]/g, '')) &&
    !/(?:https?:\/\/|\S+@\S+|\d{9,})/iu.test(answer)
  )
}
const opening = (topic: Topic | null): Question => {
  const angle: Angle = 'opening'
  const signal =
    topic?.signals.find((s) => s.kind === 'pyq_mistakes')?.kind ??
    topic?.signals.find((s) => s.kind === 'due_reviews')?.kind ??
    topic?.signals.find((s) => s.kind === 'mains_submissions')?.kind ??
    topic?.signals.find((s) => s.kind === 'reviewed_ca')?.kind
  const prompt =
    signal === 'pyq_mistakes'
      ? 'Explain a concept you previously found difficult. Which distinction matters most?'
      : signal === 'due_reviews'
        ? 'Recall one central idea from this topic. Explain it in your own words.'
        : signal === 'mains_submissions'
          ? 'Explain one public-policy question from this topic and its practical importance.'
          : signal === 'reviewed_ca'
            ? 'Discuss an issue from a headline you marked reviewed. Distinguish the reported claim from your own interpretation and what you would still check.'
            : 'Explain one important idea or public-service concern, and why it matters.'
  return { topic, angle, text: `${title(topic)}: ${prompt}`, origin: 'scripted' }
}
const templates: Record<Exclude<Angle, 'opening' | 'provider'>, string> = {
  example: 'Give one concrete example. What does it show, and what does it not show?',
  evidence: 'What source or observable evidence would you check before relying on that claim?',
  counterargument: 'What is the strongest contrary view, and how might it change your position?',
  tradeoff: 'Which affected groups face different costs or benefits? Explain a fair trade-off.',
  implementation: 'What feasible administrative step could be taken first, and by whom?',
  measurement: 'How would you measure progress without confusing correlation with causation?',
  uncertainty: 'Which assumption is least certain, and what information would change your mind?',
  comparison: 'Compare two possible approaches; in what circumstances would each fail?',
  summary: 'Give a concise, balanced conclusion that states one limitation.'
}
type ScriptAngle = Exclude<Angle, 'opening' | 'provider'>
const order: ScriptAngle[] = [
  'example',
  'evidence',
  'counterargument',
  'tradeoff',
  'implementation',
  'measurement',
  'uncertainty',
  'comparison',
  'summary'
]
function hasMarker(answer: string, angle: ScriptAngle): boolean {
  const patterns: Partial<Record<ScriptAngle, RegExp>> = {
    example: /\b(?:for example|for instance|such as|case study|illustrat\w*)\b|उदाहरण/iu,
    evidence: /\b(?:evidence|data|survey|report|source|study|statistics)\b|प्रमाण|आंकड़/iu,
    counterargument:
      /\b(?:however|although|objection|counter|critics|on the other hand)\b|लेकिन|हालाँकि/iu,
    tradeoff: /\b(?:trade[- ]?off|cost|benefit|disadvantage|affected groups)\b|लाभ|हानि/iu,
    implementation: /\b(?:implement\w*|administra\w*|first step|agency|government)\b/iu,
    measurement: /\b(?:measure\w*|indicator|outcome|metric|monitor\w*)\b/iu,
    uncertainty: /\b(?:uncertain\w*|assum\w*|unknown|limitation|not sure)\b/iu,
    comparison: /\b(?:compare\w*|alternative|whereas|versus)\b/iu,
    summary: /\b(?:conclusion|overall|in summary)\b/iu
  }
  return patterns[angle]?.test(answer) ?? false
}
export function startSession(
  id: string,
  context: Context | null,
  selected: string[]
): Session | null {
  if (
    !/^[0-9a-f]{32}$/.test(id) ||
    selected.length > 3 ||
    new Set(selected).size !== selected.length
  )
    return null
  if (selected.length && (!context || !validContext(context) || !context.roster_available))
    return null
  const topics = selected.map((id) => context?.topics.find((t) => t.id === id))
  if (topics.some((t) => !t)) return null
  const chosen = topics.filter((t): t is Topic => !!t)
  return {
    id,
    revision: 0,
    contextRevision: context && validContext(context) ? context.context_revision : null,
    topics: chosen,
    turns: [],
    current: opening(chosen[0] ?? null),
    finished: false
  }
}
function nextTopic(session: Session): Topic | null {
  if (!session.topics.length) return null
  return session.topics[Math.floor((session.turns.length + 1) / 3) % session.topics.length]
}
function nextLocal(session: Session, answer: string): Question {
  const topic = nextTopic(session)
  const used = new Set([
    ...session.turns.map((t) => normalize(t.question.text)),
    normalize(session.current?.text ?? '')
  ])
  if (topic?.id !== session.current?.topic?.id) {
    const q = opening(topic)
    if (!used.has(normalize(q.text))) return q
  }
  const angles = [
    ...order.filter((a) => !hasMarker(answer, a)),
    ...order.filter((a) => hasMarker(answer, a))
  ]
  for (const angle of angles) {
    const text = `${title(topic)}: ${templates[angle]}`
    if (!used.has(normalize(text))) return { topic, angle, text, origin: 'scripted' }
  }
  // Ten total questions, with the initial opening and nine distinct follow-ups.
  throw Error('No unused question remains')
}
export function localQuestion(session: Session, answer: string): Question | null {
  if (
    session.finished ||
    !session.current ||
    !validAnswer(answer) ||
    session.turns.length + 1 >= MAX_TURNS
  )
    return null
  return nextLocal(session, answer)
}
export function advanceSession(
  session: Session,
  answer: string,
  expectedRevision: number,
  next: Question | null
): Session | null {
  if (
    session.finished ||
    !session.current ||
    session.revision !== expectedRevision ||
    session.turns.length >= MAX_TURNS ||
    !validAnswer(answer)
  )
    return null
  const finished = session.turns.length + 1 === MAX_TURNS
  if (finished !== (next === null)) return null
  if (next) {
    if (
      !visible(next.text, 600) ||
      next.topic?.id !== nextTopic(session)?.id ||
      [...session.turns.map((t) => t.question.text), session.current.text].some(
        (q) => normalize(q) === normalize(next.text)
      )
    )
      return null
  }
  return {
    ...session,
    revision: session.revision + 1,
    turns: [...session.turns, { question: session.current, answer: answer.trim() }],
    current: next,
    finished
  }
}
export function expectedNextTopic(session: Session): Topic | null {
  return nextTopic(session)
}
export function duplicateQuestion(session: Session, text: string): boolean {
  return [...session.turns.map((t) => t.question.text), session.current?.text ?? ''].some(
    (q) => normalize(q) === normalize(text)
  )
}
