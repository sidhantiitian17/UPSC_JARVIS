import type { ScreenCatalogue } from './types'

const en = {
  applicationHeading: 'Application practice',
  applicationUnscored: 'Not part of your score. It adds no XP, coverage or review cards.',
  blankFill: 'Unused source-text blanks fill the gap.',
  applicationLabel:
    'Application question · not scored. Written by AI and checked against one exact quote. It can still be wrong.',
  blankLabel: 'Source-text blank · not scored. From the pages you read.',
  options: 'Options',
  correct: '✓ Correct',
  incorrect: '✕ Incorrect. Correct answer: {answer}',
  source: 'Source: page {page}, paragraph {paragraph}',
  notSaved: 'That was not saved. The source may have changed. Try again or continue.',
  retry: 'Retry saving',
  report: 'Report this question',
  reported: 'Question reported and removed. The scored part is unchanged.',
  dueAria: 'Optional due review supplement',
  dueSlot: 'Interleaved due review · slot {slot} of {slots}',
  dueHeading: 'Optional related due reviews',
  dueExplanation:
    'Separate FSRS review from earlier, exact source-checked reading: exact syllabus tag first, same-subject cards only fill a shortage. Optional and not scored — no gate score or XP. Continue the gate whenever you prefer.',
  dueCheck: 'Check related due reviews',
  dueClose: 'Close optional review',
  dueInventory:
    '{scored} current-source gate questions · {available} of up to {requested} due reviews available.',
  dueShortage: 'Shortage: only eligible current sources are shown.',
  dueFillCard: 'Same-subject due card (fill) · source page {page}',
  dueRelatedCard: 'Related due card · source page {page}',
  dueResume: 'Resume saved first answer',
  dueCorrect: 'Correct · correct answer: {answer}',
  dueIncorrect: 'Incorrect · correct answer: {answer}',
  dueChooseRating: 'Choose an ordinary FSRS rating. This does not change your scored gate.',
  dueAgain: 'Rate Again in review',
  dueHard: 'Rate Hard in review',
  dueGood: 'Rate Good in review',
  dueEasy: 'Rate Easy in review',
  dueChecking: 'Checking local review…',
  dueChanged: 'Due review or exact source changed. Reload optional reviews.',
  dueSaved: 'Ordinary FSRS review saved. Gate result and XP remain unchanged.'
} as const

export type GateSupplementKey = keyof typeof en
const hi: Record<GateSupplementKey, string> = {
  applicationHeading: 'अनुप्रयोग अभ्यास',
  applicationUnscored:
    'यह आपके स्कोर का हिस्सा नहीं है। इससे XP, कवरेज या दोहराव कार्ड नहीं मिलते।',
  blankFill: 'शेष जगह पढ़े गए स्रोत-पाठ के रिक्त स्थानों से भरी जाती है।',
  applicationLabel:
    'अनुप्रयोग प्रश्न · स्कोर नहीं होगा। AI ने बनाया है और एक सटीक उद्धरण से जाँचा है। फिर भी गलत हो सकता है।',
  blankLabel: 'स्रोत-पाठ का रिक्त स्थान · स्कोर नहीं होगा। आपके पढ़े पृष्ठों से।',
  options: 'विकल्प',
  correct: '✓ सही',
  incorrect: '✕ गलत। सही उत्तर: {answer}',
  source: 'स्रोत: पृष्ठ {page}, अनुच्छेद {paragraph}',
  notSaved: 'उत्तर सहेजा नहीं गया। स्रोत शायद बदल गया है। फिर कोशिश करें या आगे बढ़ें।',
  retry: 'फिर सहेजें',
  report: 'इस प्रश्न की रिपोर्ट करें',
  reported: 'प्रश्न की रिपोर्ट होकर वह हटा दिया गया। स्कोर वाला भाग नहीं बदला।',
  dueAria: 'वैकल्पिक दोहराव अभ्यास',
  dueSlot: 'बीच में दोहराव · स्लॉट {slot} / {slots}',
  dueHeading: 'वैकल्पिक संबंधित दोहराव',
  dueExplanation:
    'पहले पढ़े और स्रोत से जाँचे गए पाठ का अलग FSRS दोहराव: पहले सटीक syllabus टैग, कमी होने पर उसी विषय के कार्ड। यह वैकल्पिक है, स्कोर नहीं होगा और जाँच के स्कोर या XP पर असर नहीं होगा। जब चाहें जाँच आगे बढ़ाएँ।',
  dueCheck: 'संबंधित दोहराव देखें',
  dueClose: 'वैकल्पिक दोहराव बंद करें',
  dueInventory:
    'वर्तमान स्रोत से जाँच के {scored} प्रश्न · अधिकतम {requested} में से {available} दोहराव उपलब्ध।',
  dueShortage: 'कमी: केवल योग्य वर्तमान स्रोत दिखाए गए हैं।',
  dueFillCard: 'उसी विषय का दोहराव कार्ड (कमी पूरी करने के लिए) · स्रोत पृष्ठ {page}',
  dueRelatedCard: 'संबंधित दोहराव कार्ड · स्रोत पृष्ठ {page}',
  dueResume: 'पहले सहेजा उत्तर फिर खोलें',
  dueCorrect: 'सही · सही उत्तर: {answer}',
  dueIncorrect: 'गलत · सही उत्तर: {answer}',
  dueChooseRating: 'सामान्य FSRS रेटिंग चुनें। इससे स्कोर वाली जाँच नहीं बदलती।',
  dueAgain: 'दोहराव में फिर से रेट करें',
  dueHard: 'दोहराव में कठिन रेट करें',
  dueGood: 'दोहराव में अच्छा रेट करें',
  dueEasy: 'दोहराव में आसान रेट करें',
  dueChecking: 'स्थानीय दोहराव जाँचा जा रहा है…',
  dueChanged: 'दोहराव या सटीक स्रोत बदल गया। वैकल्पिक दोहराव फिर खोलें।',
  dueSaved: 'सामान्य FSRS दोहराव सहेजा गया। जाँच परिणाम और XP नहीं बदले।'
}
export const GATE_SUPPLEMENT_MESSAGES: ScreenCatalogue<GateSupplementKey> = { en, hi }
