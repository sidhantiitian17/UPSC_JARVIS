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
const hi: Record<Key, string> = {
  heading: 'सिलेबस का कितना हिस्सा पूरा हुआ है',
  meaning:
    'यह आपके अपने अध्ययन सत्रों, रिकॉल जाँच, पिछले सवालों और रिवीजन से गिना गया है। यह किए गए काम को दिखाता है, महारत को नहीं।',
  totals: '{units} माइक्रोथीम में से {covered} पूरे, {started} शुरू और {untouched} बाकी हैं।',
  withoutPyq: 'पूरे हुए माइक्रोथीम में से {count} से अभी कोई पिछला सवाल नहीं जुड़ा है।',
  papers: 'पेपर',
  counts: '{covered} पूरे · {started} शुरू · {untouched} बाकी',
  bar: '{title}: {covered} पूरे, {started} शुरू, {untouched} बाकी',
  steps: 'पढ़े {read} · याद किए {recalled} · सवाल हल किए {tried} · रिवीजन {revised}',
  openPaper: '{title} खोलें',
  allPapers: 'सभी पेपर',
  show: 'दिखाएँ',
  showAll: 'सब कुछ',
  showUntouched: 'सिर्फ बाकी',
  showStarted: 'सिर्फ शुरू किए हुए',
  showCovered: 'सिर्फ पूरे',
  nothing: 'इस चयन से कुछ मेल नहीं खाता।',
  lines: '{title} में UPSC सिलेबस की पंक्तियाँ',
  read: 'पढ़ना',
  recalled: 'रिकॉल',
  tried: 'सवाल',
  revised: 'रिवीजन',
  noQuestion: 'कोई सवाल नहीं जुड़ा',
  done: 'हो गया',
  notDone: 'बाकी है',
  ownRecords:
    '{count} रिकॉर्ड सीधे इस शीर्षक पर हैं। उन सत्रों के लिए माइक्रोथीम चुनें ताकि उनकी गिनती नीचे हो सके।',
  coveredRule:
    'पूरा का मतलब है पढ़ना, रिकॉल जाँच पास करना और बाद में फिर सही जवाब देना। यदि पिछला सवाल जुड़ा है तो उसे भी हल करना ज़रूरी है।',
  draft: 'मसौदा',
  draftNote:
    'गाढ़े अक्षरों वाली पंक्तियाँ UPSC के अपने शब्द हैं। उनके नीचे माइक्रोथीम का विभाजन आपकी समीक्षा होने तक मसौदा है।',
  loading: 'पूरे हुए हिस्से की गिनती हो रही है…',
  unavailable: 'अभी सिलेबस की प्रगति नहीं दिखाई जा सकती। सिलेबस फिर से खोलें।',
  failed: 'प्रगति नहीं पढ़ पाए। क्या स्थानीय सेवा चल रही है?',
  retry: 'फिर कोशिश करें',
  startReview: 'त्वरित समीक्षा: {count} पंक्तियाँ बाकी',
  reviewDone: 'आपने हर पंक्ति की समीक्षा कर ली है।',
  reviewHeading: 'माइक्रोथीम की त्वरित समीक्षा',
  reviewRule:
    'UPSC की पंक्ति और उसके नीचे के विभाजन को पढ़ें। बटन केवल यहाँ दिए हुए बिंदुओं पर आपकी समीक्षा चिह्नित करता है।',
  reviewUnlocks:
    'विषय की समय-सारणी, लंबी योजनाएँ, बार-बार पूछे गए सवालों के विषय, समाचार लिंक, रिकॉल जाँच और इंटरव्यू के विषय केवल आपके समीक्षित माइक्रोथीम का उपयोग करते हैं।',
  reviewAgain:
    'समीक्षा के बाद ऐप पहले की समाचार स्वीकृतियों और विषय की समय-सारणी की फिर से पुष्टि करने को कहेगा।',
  reviewPaper: 'पेपर',
  reviewLeft: 'यहाँ {count} पंक्तियाँ बाकी हैं',
  reviewLine: 'UPSC की पंक्ति',
  reviewItems: 'जिन बिंदुओं को यह समीक्षा चिह्नित करेगी',
  looksRight: 'ठीक है, अगला ({count})',
  skip: 'छोड़ें',
  closeReview: 'सिलेबस की प्रगति पर वापस',
  marked: '{count} बिंदुओं को समीक्षित चिह्नित किया गया।',
  noneLeft: 'यहाँ समीक्षा के लिए कुछ बाकी नहीं है।',
  saveFailed: 'सहेज नहीं पाए। कुछ भी चिह्नित नहीं हुआ।'
}

export const SYLLABUS_COVER_MESSAGES: ScreenCatalogue<Key> = { en, hi }

export function useCoverText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(SYLLABUS_COVER_MESSAGES, locale, key, vars)
}
