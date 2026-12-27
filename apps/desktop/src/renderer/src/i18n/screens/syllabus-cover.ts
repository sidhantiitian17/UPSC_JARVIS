import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  heading: 'How much of the syllabus is covered',
  meaning:
    'Counted from your own sessions, recall checks, past questions and reviews. It shows what was done, not mastery.',
  totals: '{covered} covered, {started} started and {untouched} untouched, of {units} microthemes.',
  withoutPyq: '{count} of the covered ones have no past question tagged to them yet.',
  papers: 'Papers',
  counts: '{covered} covered · {started} started · {untouched} untouched',
  bar: '{title}: {covered} covered, {started} started, {untouched} untouched',
  steps: 'Read {read} · Recalled {recalled} · Questions {tried} · Revised {revised}',
  openPaper: 'Open {title}',
  allPapers: 'All papers',
  show: 'Show',
  showAll: 'Everything',
  showUntouched: 'Only untouched',
  showStarted: 'Only started',
  showCovered: 'Only covered',
  nothing: 'Nothing here matches this choice.',
  lines: 'Lines of the UPSC syllabus in {title}',
  read: 'Read',
  recalled: 'Recalled',
  tried: 'Questions',
  revised: 'Revised',
  noQuestion: 'No question tagged',
  done: 'done',
  notDone: 'not done',
  ownRecords:
    '{count} records are on this heading itself. Choose a microtheme for those sessions to count them below.',
  coveredRule:
    'Covered means read, recall check passed and answered right again later. A past question is needed too when one is tagged.',
  draft: 'Draft',
  draftNote:
    'The bold lines are UPSC’s own words. The microthemes under them are a draft breakdown until you review them.',
  loading: 'Counting what is covered…',
  unavailable: 'Coverage cannot be shown right now. Reload the syllabus.',
  failed: 'Could not read the coverage. Is the local service running?',
  retry: 'Try again',
  startReview: 'Quick review: {count} lines left',
  reviewDone: 'You have reviewed every line.',
  reviewHeading: 'Quick review of the microthemes',
  reviewRule:
    'Read the UPSC line and the breakdown under it. The button marks exactly the items listed here as reviewed by you.',
  reviewUnlocks:
    'Topic schedules, long plans, repeated past-question themes, news links, recall checkpoints and interview topics use only microthemes you reviewed.',
  reviewAgain:
    'After a review the app asks you to confirm earlier news approvals and topic schedules again.',
  reviewPaper: 'Paper',
  reviewLeft: '{count} lines left here',
  reviewLine: 'UPSC line',
  reviewItems: 'Items this marks',
  looksRight: 'Looks right, next ({count})',
  skip: 'Skip',
  closeReview: 'Back to coverage',
  marked: '{count} items marked as reviewed.',
  noneLeft: 'Nothing is left to review here.',
  saveFailed: 'Could not save this. Nothing was marked.'
} as const
type Key = keyof typeof en
// The Hindi text is still to be written; until then the English text is shown.
export const SYLLABUS_COVER_MESSAGES: ScreenCatalogue<Key> = { en, hi: en }

export function useCoverText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(SYLLABUS_COVER_MESSAGES, locale, key, vars)
}
