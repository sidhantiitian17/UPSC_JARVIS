import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  back: 'Back to PYQ Lab',
  locked: 'Finish the recall or privacy check before opening source practice.',
  heading: 'Statement trainer',
  refresh: 'Refresh round',
  genericError: 'Statement round load nahi hua. Try again.',
  changed: 'This statement round changed or its source is gone. Refresh the round.',
  checking: 'Checking current local book sources…',
  unavailable: 'Abhi koi statement question nahi ban sakta.',
  anchor:
    '{label} Anchored to {year} Prelims GS-I Question {number}: “{stem}” Match the text, not factual truth. Some statements reproduce exact source lines; one may have an altered number. The original lines appear only after checking or skipping.',
  consider: 'Consider the following statements',
  statements: 'Statements',
  mark: 'Mark statement {n}',
  matches: 'Matches source',
  altered: 'Altered',
  unsure: 'Unsure',
  countPrompt: 'How many statements match the source verbatim?',
  imply: 'Your source-match marks imply a count of {n}.',
  check: 'Check count',
  skip: 'Skip — not sure which lines match',
  count: 'Match count: {n}.',
  chosen: 'You chose {n}.',
  verdicts: 'Statement verdicts',
  alteredFromSource: 'Altered from source',
  markDiffered: 'your source-match mark differed',
  markAgreed: 'your source-match mark agreed',
  source: 'Source ({title}, page {page}): “{line}”',
  next: 'Next statement round',
  correct: 'Source-match count agrees.',
  incorrect: 'Source-match count differs — compare each original line.',
  skipped: 'Skipped — skip bhi ek decision hai; source lines neeche dekho.',
  reasoningWarning: 'Count agrees, but some source-match marks differed — check your reasoning.'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  back: 'PYQ प्रयोगशाला पर वापस जाएँ',
  locked: 'स्रोत अभ्यास खोलने से पहले याद्दाश्त या गोपनीयता जाँच पूरी करें।',
  heading: 'कथन गिनती अभ्यास',
  refresh: 'अभ्यास फिर लोड करें',
  genericError: 'कथन अभ्यास लोड नहीं हुआ। फिर से कोशिश करें।',
  changed: 'कथन अभ्यास बदल गया है या स्रोत नहीं है। अभ्यास फिर लोड करें।',
  checking: 'मौजूदा स्थानीय किताबों के स्रोतों की जाँच हो रही है…',
  unavailable: 'अभी कोई कथन प्रश्न नहीं बन सकता।',
  anchor:
    '{label} आधार: प्रारंभिक परीक्षा {year}, GS-I प्रश्न {number}: “{stem}” टेक्स्ट का मिलान करें, तथ्य की सत्यता नहीं। कुछ कथन स्रोत की हूबहू पंक्तियाँ हैं; किसी एक में संख्या बदली हो सकती है। मूल पंक्तियाँ सिर्फ़ जाँचने या छोड़ने के बाद दिखेंगी।',
  consider: 'निम्नलिखित कथनों पर विचार करें',
  statements: 'कथन',
  mark: 'कथन {n} पर निशान लगाएँ',
  matches: 'स्रोत से मेल खाता है',
  altered: 'बदला गया',
  unsure: 'निश्चित नहीं',
  countPrompt: 'कितने कथन स्रोत से हूबहू मेल खाते हैं?',
  imply: 'आपके स्रोत-मिलान के निशानों से {n} की गिनती बनती है।',
  check: 'गिनती जाँचें',
  skip: 'छोड़ें — पता नहीं कौन सी पंक्तियाँ मेल खाती हैं',
  count: 'मिलान की गिनती: {n}।',
  chosen: 'आपने {n} चुना।',
  verdicts: 'कथनों की जाँच',
  alteredFromSource: 'स्रोत से बदला गया',
  markDiffered: 'आपका स्रोत-मिलान निशान अलग था',
  markAgreed: 'आपका स्रोत-मिलान निशान सही मिला',
  source: 'स्रोत ({title}, पृष्ठ {page}): “{line}”',
  next: 'अगला कथन अभ्यास',
  correct: 'स्रोत से मेल खाने वाले कथनों की गिनती सही है।',
  incorrect: 'स्रोत-मिलान की गिनती अलग है — प्रत्येक मूल पंक्ति से तुलना करें।',
  skipped: 'छोड़ दिया — छोड़ना भी एक निर्णय है; स्रोत की पंक्तियाँ नीचे देखें।',
  reasoningWarning: 'गिनती सही है, पर कुछ स्रोत-मिलान निशान अलग थे — अपना तर्क जाँचें।'
}

export const STATEMENT_TRAINER_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function useStatementText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(STATEMENT_TRAINER_MESSAGES, locale, key, vars)
}
