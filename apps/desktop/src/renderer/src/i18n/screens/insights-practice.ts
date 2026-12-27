import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'
const en = {
  testTitle: 'Weekly consolidation test',
  timerBlocked: 'Available when your timer and recall gate are clear.',
  testHint:
    'One test per week, up to 30 mixed questions from your due cards and other recorded, source-checked questions. Practice score only — no scheduling ratings, study credit or XP. Answers are saved as a draft on this device until you submit.',
  testExcluded:
    'Excluded from the score: the recorded question changed after this test was created.',
  testEmpty:
    'Study and review a little first — next week’s test will use what is recorded by then.',
  testOpenError: 'Could not open this week’s test.',
  testSubmitError: 'Could not submit this week’s test. Your answers were not stored.',
  testDraftError: 'Draft answers could not be saved on this device.',
  testOpening: 'Opening…',
  testOpen: 'Open this week’s test',
  testSubmitting: 'Submitting…',
  testSubmit: 'Submit weekly test',
  testDue: 'due card',
  testSource: 'source-checked question',
  correct: 'Correct.',
  incorrect: 'Incorrect.',
  skipped: 'Skipped.',
  testPools: '{week} · week of {date} · {due} due · {verified} source-checked',
  testResult:
    '{correct} of {total} correct in this week’s practice test. {answered} answered · {skipped} skipped',
  testResultExcluded: ' · {count} excluded because the recorded question changed',
  testQuestion: 'Question {position} of {total}',
  recordedAnswer: 'Recorded answer: {answer}',
  testExplanation: 'Saved explanation (unreviewed): {text}',
  practiceTitle: 'Weekly consolidation',
  practiceHint:
    'Practise up to 30 recorded questions from today’s eligible review queue. No scheduling ratings, study credit or XP. Served reveals only mark exposure.',
  practiceLoading: 'Loading eligible practice cards…',
  practiceRestart: 'Restart practice',
  practiceEmpty: 'No eligible review cards under the current daily allowance.',
  practiceChoose: 'Choose a practice answer',
  practiceChecking: 'Checking the current queue…',
  practiceCheck: 'Check practice answer',
  practiceQueueError: 'Could not load your current review queue.',
  practiceChanged:
    'This question changed or is no longer eligible. Restart from the current queue.',
  practiceCheckError: 'Could not recheck this question. No answer was revealed.',
  practiceClose: 'Close consolidation practice',
  practiceStart: 'Start consolidation practice',
  practiceFinish: 'Finish practice',
  practiceNext: 'Next practice card',
  practiceCount: '{count} of {cap} practice cards available.',
  practiceResult: '{correct} of {total} correct in this practice set.',
  practiceCard: 'Card {index} of {count} · {subject}',
  practicePyq: 'Open recorded {year} {paper} PYQ'
} as const
export type PracticeKey = keyof typeof en
const hi: Record<PracticeKey, string> = {
  testTitle: 'साप्ताहिक समेकन परीक्षा',
  timerBlocked: 'टाइमर और रिकॉल गेट समाप्त होने पर उपलब्ध होगा।',
  testHint:
    'प्रति सप्ताह एक परीक्षा, देय कार्ड और अन्य दर्ज, स्रोत-जाँचे प्रश्नों से अधिकतम 30 मिश्रित प्रश्न। केवल अभ्यास अंक — शेड्यूलिंग रेटिंग, अध्ययन श्रेय या XP नहीं। जमा करने तक उत्तर इसी डिवाइस पर मसौदे के रूप में सहेजे जाते हैं।',
  testExcluded: 'अंकों से बाहर: परीक्षा बनाए जाने के बाद दर्ज प्रश्न बदल गया।',
  testEmpty:
    'पहले थोड़ा अध्ययन और पुनरावृत्ति करें — अगले सप्ताह की परीक्षा तब तक दर्ज सामग्री इस्तेमाल करेगी।',
  testOpenError: 'इस सप्ताह की परीक्षा नहीं खुल सकी।',
  testSubmitError: 'इस सप्ताह की परीक्षा जमा नहीं हुई। आपके उत्तर सहेजे नहीं गए।',
  testDraftError: 'इस डिवाइस पर मसौदा उत्तर सहेजे नहीं जा सके।',
  testOpening: 'खुल रही है…',
  testOpen: 'इस सप्ताह की परीक्षा खोलें',
  testSubmitting: 'जमा हो रही है…',
  testSubmit: 'साप्ताहिक परीक्षा जमा करें',
  testDue: 'देय कार्ड',
  testSource: 'स्रोत-जाँचा प्रश्न',
  correct: 'सही।',
  incorrect: 'गलत।',
  skipped: 'छोड़ा गया।',
  testPools: '{week} · {date} का सप्ताह · {due} देय · {verified} स्रोत-जाँचे',
  testResult:
    'इस सप्ताह की अभ्यास परीक्षा में {total} में से {correct} सही। {answered} उत्तर दिए · {skipped} छोड़े',
  testResultExcluded: ' · {count} बाहर क्योंकि दर्ज प्रश्न बदला',
  testQuestion: 'प्रश्न {position} / {total}',
  recordedAnswer: 'दर्ज उत्तर: {answer}',
  testExplanation: 'सहेजा स्पष्टीकरण (असमीक्षित): {text}',
  practiceTitle: 'साप्ताहिक समेकन अभ्यास',
  practiceHint:
    'आज की पात्र पुनरावृत्ति सूची से अधिकतम 30 दर्ज प्रश्नों का अभ्यास करें। शेड्यूलिंग रेटिंग, अध्ययन श्रेय या XP नहीं। उत्तर खोलने पर केवल देखने का रिकॉर्ड होता है।',
  practiceLoading: 'पात्र अभ्यास कार्ड लोड हो रहे हैं…',
  practiceRestart: 'अभ्यास फिर शुरू करें',
  practiceEmpty: 'वर्तमान दैनिक सीमा के तहत कोई पात्र पुनरावृत्ति कार्ड नहीं है।',
  practiceChoose: 'अभ्यास का उत्तर चुनें',
  practiceChecking: 'वर्तमान सूची की जाँच हो रही है…',
  practiceCheck: 'अभ्यास उत्तर जाँचें',
  practiceQueueError: 'वर्तमान पुनरावृत्ति सूची लोड नहीं हो सकी।',
  practiceChanged: 'यह प्रश्न बदल गया या अब पात्र नहीं है। वर्तमान सूची से फिर शुरू करें।',
  practiceCheckError: 'यह प्रश्न फिर नहीं जाँचा जा सका। कोई उत्तर नहीं खोला गया।',
  practiceClose: 'समेकन अभ्यास बंद करें',
  practiceStart: 'समेकन अभ्यास शुरू करें',
  practiceFinish: 'अभ्यास समाप्त करें',
  practiceNext: 'अगला अभ्यास कार्ड',
  practiceCount: '{cap} में से {count} अभ्यास कार्ड उपलब्ध।',
  practiceResult: 'इस अभ्यास सेट में {total} में से {correct} सही।',
  practiceCard: 'कार्ड {index} / {count} · {subject}',
  practicePyq: 'दर्ज {year} {paper} PYQ खोलें'
}
export const INSIGHTS_PRACTICE_MESSAGES: ScreenCatalogue<PracticeKey> = { en, hi }
export function usePracticeText(): (
  key: PracticeKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(INSIGHTS_PRACTICE_MESSAGES, locale, key, vars)
}
