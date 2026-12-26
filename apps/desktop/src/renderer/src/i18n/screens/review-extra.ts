import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  shutdown: 'Shutdown recall',
  closeShutdown: 'Close shutdown recall',
  continueTomorrow: 'Continue to tomorrow’s intention',
  options: 'Options',
  progress: 'Card {index} of {total}',
  loadError: 'Could not load your review cards. Is the local service running?',
  freshError: 'Could not confirm this fresh answer. No replacement cards will be added.',
  answerError: 'Could not confirm the answer. Reload the queue to resume its recorded choice.',
  changedError: 'This card has changed. Reload the review queue.',
  ratingError: 'Could not save that rating. Try again.',
  correct: '✓ Correct',
  incorrect: '✕ Incorrect. Correct answer: {answer}',
  paper: 'Recorded paper: {year} {paper}, question {number}, page {page}.',
  oneReviewed: '{count} card reviewed. Nice work.',
  manyReviewed: '{count} cards reviewed. Nice work.',
  privateError: 'Could not verify this private export. Refresh the selection before trying again.',
  stale: 'Selected cards changed. Refresh and review a new export; no file was saved.',
  exportError:
    'Could not confirm the export. Check the chosen folder before retrying; no overwrite is attempted.',
  region: 'Private phone revision export',
  heading: 'Phone revision export',
  description:
    'A private Anki deck (.apkg) or a plain text file (TSV) for your phone. Only due cards whose exact current answer was already exposed locally are eligible. Export never reveals a new answer, changes review history or schedules any card.',
  open: 'Open phone revision export',
  checking: 'Checking private export…',
  refresh: 'Refresh eligible phone cards',
  inventory:
    '{eligible} eligible in {scanned} checked · {unexposed} unexposed · {unsafe} unsafe or unsupported · {omitted} beyond first 100 queue entries.',
  unexposed:
    'If a card is unexposed, use its separate explicit local answer preview if you choose; that exposure means the generation is no longer a clean first-response measurement. Do not assume future Anki reviews sync back.',
  item: '{label} · due {due} · card {id}',
  permission: 'I confirm my private use of the selected card text and answers.',
  preview: 'Preview selected phone cards',
  previewAria: 'Exact phone export preview',
  verify: 'Review exact private export',
  bytes: '{rows} notes · {bytes} UTF-8 bytes. No source files, media, URL or scheduling payload.',
  hash: 'File SHA-256: {hash}',
  noteId: 'Note ID: {id}',
  answer: 'Answer: {answer}',
  due: 'Due at export: {due} · {source}',
  instructions:
    "The Anki deck needs no setup: open it on your phone, and importing a newer deck later updates the same cards. For the TSV, keep HTML off and map the columns yourself; a card whose text changed comes in as a new note. Imported cards have Anki's own scheduling, not JARVIS FSRS. Choose a private folder on this computer or a USB drive, not a network drive or a synced folder.",
  approve:
    'I reviewed this exact private TSV preview and want to choose a new local file. The Anki deck holds the same cards.',
  saveAnki: 'Save Anki deck',
  saveTsv: 'Save private revision TSV',
  saved: 'Saved private {format}: {path}',
  exists: 'The chosen file already exists. Choose another filename.',
  cancelled: 'Export cancelled.',
  invalid:
    'This place cannot be used. Choose a folder on this computer or a USB drive, not a network drive.',
  notCompleted: 'Export not completed: {kind}.',
  close: 'Close phone revision export'
} as const

export type ReviewTextKey = keyof typeof en

const hi: Record<ReviewTextKey, string> = {
  shutdown: 'दिन का अंतिम रिकॉल',
  closeShutdown: 'अंतिम रिकॉल बंद करें',
  continueTomorrow: 'कल के इरादे पर जाएँ',
  options: 'विकल्प',
  progress: 'कार्ड {index} / {total}',
  loadError: 'रिवीजन कार्ड लोड नहीं हुए। क्या स्थानीय सेवा चल रही है?',
  freshError: 'इस नए उत्तर की पुष्टि नहीं हो सकी। कोई नया कार्ड नहीं जोड़ा जाएगा।',
  answerError: 'उत्तर की पुष्टि नहीं हो सकी। दर्ज विकल्प जारी रखने के लिए सूची फिर लोड करें।',
  changedError: 'यह कार्ड बदल गया है। रिवीजन सूची फिर लोड करें।',
  ratingError: 'रेटिंग सहेजी नहीं जा सकी। फिर कोशिश करें।',
  correct: '✓ सही',
  incorrect: '✕ गलत। सही उत्तर: {answer}',
  paper: 'दर्ज पेपर: {year} {paper}, प्रश्न {number}, पृष्ठ {page}।',
  oneReviewed: '{count} कार्ड का रिवीजन पूरा। अच्छा काम।',
  manyReviewed: '{count} कार्ड का रिवीजन पूरा। अच्छा काम।',
  privateError:
    'इस निजी एक्सपोर्ट की पुष्टि नहीं हो सकी। फिर कोशिश करने से पहले चयन रीफ़्रेश करें।',
  stale: 'चुने गए कार्ड बदल गए। रीफ़्रेश करके नया एक्सपोर्ट जाँचें; कोई फ़ाइल नहीं सहेजी गई।',
  exportError:
    'एक्सपोर्ट की पुष्टि नहीं हो सकी। फिर कोशिश करने से पहले चुना हुआ फ़ोल्डर जाँचें; पुरानी फ़ाइल पर नहीं लिखा जाएगा।',
  region: 'निजी फ़ोन रिवीजन एक्सपोर्ट',
  heading: 'फ़ोन रिवीजन एक्सपोर्ट',
  description:
    'आपके फ़ोन के लिए निजी Anki deck (.apkg) या साधारण टेक्स्ट फ़ाइल (TSV)। केवल वे देय कार्ड योग्य हैं जिनका सही वर्तमान उत्तर पहले इसी डिवाइस पर दिखाया गया है। एक्सपोर्ट नया उत्तर नहीं दिखाता, रिवीजन इतिहास नहीं बदलता और कार्ड शेड्यूल नहीं करता।',
  open: 'फ़ोन रिवीजन एक्सपोर्ट खोलें',
  checking: 'निजी एक्सपोर्ट जाँच रहे हैं…',
  refresh: 'योग्य फ़ोन कार्ड रीफ़्रेश करें',
  inventory:
    '{scanned} की जाँच में {eligible} योग्य · {unexposed} उत्तर नहीं देखे गए · {unsafe} असुरक्षित या असमर्थित · {omitted} पहले 100 से बाहर।',
  unexposed:
    'यदि कार्ड का उत्तर नहीं देखा गया है, तो चाहें तो उसका अलग स्थानीय उत्तर प्रीव्यू खोलें; इसके बाद वह पहली प्रतिक्रिया का निष्पक्ष माप नहीं रहेगा। यह न मानें कि भविष्य के Anki रिवीजन वापस सिंक होंगे।',
  item: '{label} · देय {due} · कार्ड {id}',
  permission: 'मैं चुने गए कार्ड के पाठ और उत्तरों का निजी उपयोग करने की पुष्टि करता/करती हूँ।',
  preview: 'चुने गए फ़ोन कार्ड का प्रीव्यू',
  previewAria: 'फ़ोन एक्सपोर्ट का सटीक प्रीव्यू',
  verify: 'सटीक निजी एक्सपोर्ट जाँचें',
  bytes: '{rows} नोट · {bytes} UTF-8 बाइट। कोई स्रोत फ़ाइल, मीडिया, URL या शेड्यूलिंग डेटा नहीं।',
  hash: 'फ़ाइल SHA-256: {hash}',
  noteId: 'नोट ID: {id}',
  answer: 'उत्तर: {answer}',
  due: 'एक्सपोर्ट के समय देय: {due} · {source}',
  instructions:
    'Anki deck को सेटअप नहीं चाहिए: फ़ोन पर खोलें। बाद में नई deck आयात करने पर वही कार्ड अपडेट होंगे। TSV के लिए HTML बंद रखें और कॉलम खुद मिलाएँ; बदले पाठ वाला कार्ड नया नोट बनेगा। आयात किए कार्ड Anki के शेड्यूल पर चलेंगे, JARVIS FSRS पर नहीं। इसी कंप्यूटर या USB ड्राइव का निजी फ़ोल्डर चुनें, नेटवर्क या सिंक फ़ोल्डर नहीं।',
  approve:
    'मैंने यह सटीक निजी TSV प्रीव्यू जाँचा है और नई स्थानीय फ़ाइल चुनना चाहता/चाहती हूँ। Anki deck में वही कार्ड हैं।',
  saveAnki: 'Anki deck सहेजें',
  saveTsv: 'निजी रिवीजन TSV सहेजें',
  saved: 'निजी {format} सहेजा गया: {path}',
  exists: 'चुनी हुई फ़ाइल पहले से है। दूसरा फ़ाइल नाम चुनें।',
  cancelled: 'एक्सपोर्ट रद्द हुआ।',
  invalid:
    'इस स्थान का उपयोग नहीं हो सकता। इसी कंप्यूटर या USB ड्राइव का फ़ोल्डर चुनें, नेटवर्क ड्राइव नहीं।',
  notCompleted: 'एक्सपोर्ट पूरा नहीं हुआ: {kind}।',
  close: 'फ़ोन रिवीजन एक्सपोर्ट बंद करें'
}

export const REVIEW_EXTRA_MESSAGES: ScreenCatalogue<ReviewTextKey> = { en, hi }

export function useReviewText() {
  const { locale } = useLocale()
  return (key: ReviewTextKey, vars?: Record<string, string | number>): string =>
    screenText(REVIEW_EXTRA_MESSAGES, locale, key, vars)
}
