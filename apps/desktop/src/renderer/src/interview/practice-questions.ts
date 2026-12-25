export const TOPIC_LIMIT = 80
export const TOPIC_FIELDS = [
  ['home', 'Home area'],
  ['education', 'Education or work'],
  ['hobby', 'Hobby or interest'],
  ['service', 'Public service interest']
] as const

export const PANEL_STYLES = [
  ['friendly', 'Conversational'],
  ['probing', 'Probing'],
  ['rapid', 'Rapid-fire'],
  ['stern', 'Stern']
] as const

type Topic = (typeof TOPIC_FIELDS)[number][0]
type Style = (typeof PANEL_STYLES)[number][0]
export type PracticeQuestion = { topic: string; text: string }

const PROFILE_PROMPTS: Record<Topic, Record<Style, string>> = {
  home: {
    friendly: 'What is one change in this area you have observed yourself? Why did it matter?',
    probing: 'What trade-off would you examine before proposing a change here?',
    rapid: 'Name one local concern and one first step to understand it.',
    stern: 'Many officers have promised change here. Why should anyone believe you would do better?'
  },
  education: {
    friendly: 'What did you learn in this field that could make a public service more useful?',
    probing: 'Where would applying an idea from this field to public policy backfire?',
    rapid: 'Give one practical use of this field in public administration.',
    stern: 'The public paid for part of your training in this field. How do you justify leaving it?'
  },
  hobby: {
    friendly: 'How did you start this interest, and what has it taught you?',
    probing: 'What is a popular assumption about this interest that you disagree with, and why?',
    rapid: 'Name one transferable skill this interest taught you.',
    stern: 'Convince us that this is a real interest and not a line written for the form.'
  },
  service: {
    friendly: 'Describe what draws you to this area of service.',
    probing: 'What would you do if people judged success in this area differently from your team?',
    rapid: 'Name one result you would measure in this area.',
    stern: 'That sounds rehearsed. What have you actually done that shows this interest?'
  }
}

const GENERAL_PROMPTS: Record<Style, readonly string[]> = {
  friendly: [
    'Tell us about a public-service issue you would like to understand better.',
    'Describe a time you changed your mind after listening to someone.',
    'How would you explain a difficult decision to someone affected by it?'
  ],
  probing: [
    'What would you do if evidence challenged the public policy you preferred?',
    'When might a fair-looking performance target disadvantage some people?',
    'If a decision must be made before all the facts are known, what would you disclose?'
  ],
  rapid: [
    'Name one public problem you would like to understand better.',
    'Give one example of a trade-off in local administration.',
    'Name one sign that a policy is not reaching the people it is intended to help.'
  ],
  stern: [
    'You disagree with a lawful order from your senior. Do you obey, yes or no? Defend it.',
    'Tell us about a failure that was your own fault, without naming anyone else.',
    'Your last answer pleased everyone. What is your position, and who will be unhappy with it?'
  ]
}

export function buildPracticeQuestions(input: FormData): PracticeQuestion[] {
  const candidate = input.get('panel')
  const style = PANEL_STYLES.find(([id]) => id === candidate)?.[0] ?? 'friendly'
  const topics = TOPIC_FIELDS.flatMap(([key]) => {
    const value = input.get(key)
    const topic =
      typeof value === 'string' ? value.slice(0, TOPIC_LIMIT).replace(/\p{C}/gu, '').trim() : ''
    return topic ? [{ topic, text: PROFILE_PROMPTS[key][style] }] : []
  })
  // A three-question rehearsal always works without personal information; extra
  // optional topics remain available if the aspirant fills all four fields.
  return [
    ...topics,
    ...GENERAL_PROMPTS[style]
      .slice(0, Math.max(0, 3 - topics.length))
      .map((text) => ({ topic: '', text }))
  ]
}
