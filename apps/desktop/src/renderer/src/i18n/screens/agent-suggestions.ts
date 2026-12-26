/**
 * English UI strings for the assistant's own suggestions. What the assistant says comes from the
 * engine in the language the owner chose. Hindi translations are added separately by the i18n lane.
 */
export const AGENT_SUGGESTIONS_EN = {
  proactive: 'Suggest things by itself while the app is open',
  daily: 'Most suggestions in a day',
  dailyHint: 'Break reminders after a focus block are not counted.',
  language: 'Language of its suggestions',
  hinglish: 'Hinglish',
  english: 'English',
  dismiss: 'Dismiss suggestion',
  silenced: 'Silent until {date}: {kind}, because you dismissed it three times in a row.',
  bringBack: 'Bring back: {kind}',
  kinds: {
    break: 'Break after a focus block',
    gate: 'Recall gate',
    plan: 'Plan for the day',
    review: 'Revision cards',
    evening: 'Evening check',
    next: 'One thing to do now',
    comeback: 'Coming back after some days',
    sure: 'Sure mistakes to try again',
    mock: 'Topics after a mock'
  }
} as const
