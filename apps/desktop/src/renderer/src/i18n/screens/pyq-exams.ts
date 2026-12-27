import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  privateHeading: 'Private custom mock',
  discard: 'Close and discard mock',
  privateIntro:
    'Questions and answers stay in this open screen. Nothing is saved, sent to AI, or added to PYQ history.',
  example: 'Load a format example',
  json: 'Questions as JSON (answerIndex: A=0, B=1, C=2, D=3)',
  authorize: 'I wrote these questions or have permission to use them.',
  validate: 'Validate and preview',
  validOne: '{count} validated question',
  validMany: '{count} validated questions',
  answerKey: ' (your answer key)',
  minutes: 'Minutes (blank for untimed)',
  reward: 'Marks for a correct answer',
  usePenalty: 'Deduct marks for a wrong answer',
  penalty: 'Marks deducted',
  durationInvalid: 'Enter a whole number of minutes from 1 to 180.',
  pointsInvalid:
    'Use positive marks up to 100, at most two decimals, and a penalty no larger than the marks awarded.',
  start: 'Start practice',
  question: 'Question {number} of {total}',
  timer: '{time} remaining',
  clear: 'Clear answer',
  previous: 'Previous',
  next: 'Next',
  finish: 'Finish and score',
  practiceResult: 'Practice result (using your answer key)',
  score: '{points} / {total} marks · {correct} correct · {wrong} wrong · {skipped} skipped',
  answerResult: '{number}. {question} — Your answer: {answer}; key: {key}.',
  skippedAnswer: 'Skipped',
  editAgain: 'Edit or practice again',
  validateError: 'Could not validate these questions.',
  jsonSize: 'Use at most 65,536 characters.',
  jsonFormat: 'Paste valid JSON using the example format.',
  questionCount: 'Provide an array of 1 to 50 questions.',
  questionError: 'Question {number}: {reason}',
  objectExpected: 'expected an object.',
  fieldsExpected: 'use question, options and answerIndex only; question limit is 2,000 characters.',
  choicesExpected: 'provide four choices, each up to 500 characters.',
  distinctExpected: 'choices must be distinct.',
  indexExpected: 'answerIndex must be 0, 1, 2 or 3 (A, B, C or D).',
  duplicate: 'duplicate question.',
  back: 'Back to PYQ Lab',
  strategy: 'Attempt strategy',
  strategyIntro:
    'A what-if calculation, not a prediction of your UPSC marks, accuracy or rank. Enter your own assumptions for both scenarios. Nothing is saved or counted as an actual attempt or XP.',
  comparisonType: 'Comparison type',
  explicit: 'Explicit counts',
  expected: 'Expected value',
  rule: 'Hypothetical marking rule',
  correctPoints: 'Correct points',
  wrongDeduction: 'Wrong deduction',
  pointHelp:
    'Enter a decimal (up to three decimal places) or a fraction, for example 2/3. Deduction is a nonnegative value to subtract; skipped questions earn zero.',
  scenario: 'Scenario {id}',
  scenarioCorrect: '{name} correct',
  scenarioWrong: '{name} wrong',
  scenarioSkipped: '{name} skipped',
  scenarioAttempted: '{name} attempted',
  scenarioAccuracy: '{name} accuracy assumption (%)',
  scenarioAccuracyLabel: '{name} accuracy assumption',
  scenarioTotal: '{name} total',
  totalsHelp: 'Both sets must have the same total questions (1 to 1000).',
  accuracyHelp:
    'Accuracy is your own assumed percentage, not inferred from your history. Expected value is an average under these assumptions, not a predicted result or probability of passing.',
  paperTotal: 'Paper total',
  expectedHelp:
    'Shared total 1 to 1000; accuracy 0 to 100%, up to three decimal places. All unattempted questions count as skips.',
  compare: 'Compare scenarios',
  exact: 'Hypothetical points, exact arithmetic',
  expectedPoints: 'Expected points under your assumptions',
  scenarioPoints: 'Scenario {id}: {points} points ({attempted}/{total} attempted)',
  difference: 'B minus A: {difference} points',
  exactRule:
    'Points = correct count × correct points − wrong count × wrong deduction. This difference only follows from your given hypothetical counts.',
  expectedRule:
    'Expected points = attempted × (assumed accuracy probability × correct points − (1 − assumed accuracy probability) × wrong deduction).',
  exactFractions: 'Fractions are exact, not rounded.',
  assumptionsError: 'Check the scenario assumptions.',
  pointFormat: '{label} must be a nonnegative decimal (up to 3 places) or fraction.',
  pointRangeZero: '{label} must be from 0 to 1000, with a nonzero denominator.',
  pointRange: '{label} must be greater than 0 to 1000, with a nonzero denominator.',
  countRange: '{label} must be a whole number from 0 to 1000.',
  totalRange: '{label} must be from 1 to 1000.',
  equalTotals: 'Both scenarios must have the same total questions.',
  attemptedBeyond: '{label} cannot exceed the paper total.',
  accuracyFormat: '{label} must be a percentage from 0 to 100, up to three decimal places.',
  accuracyRange: '{label} must be from 0 to 100 percent.'
} as const

type Key = keyof typeof en
type Translate = (key: Key, vars?: Record<string, string | number>) => string
const hi: Record<Key, string> = {
  privateHeading: 'निजी कस्टम मॉक',
  discard: 'मॉक बंद करें और हटाएँ',
  privateIntro:
    'प्रश्न और उत्तर इसी खुली स्क्रीन में रहते हैं। कुछ भी सहेजा नहीं जाता, AI को भेजा नहीं जाता और PYQ इतिहास में नहीं जुड़ता।',
  example: 'फ़ॉर्मेट का उदाहरण लोड करें',
  json: 'JSON में प्रश्न (answerIndex: A=0, B=1, C=2, D=3)',
  authorize: 'मैंने ये प्रश्न लिखे हैं या इन्हें इस्तेमाल करने की अनुमति है।',
  validate: 'जाँचें और पूर्वावलोकन देखें',
  validOne: '{count} जाँचा गया प्रश्न',
  validMany: '{count} जाँचे गए प्रश्न',
  answerKey: ' (आपकी उत्तर कुंजी)',
  minutes: 'मिनट (बिना टाइमर के खाली छोड़ें)',
  reward: 'सही उत्तर के अंक',
  usePenalty: 'गलत उत्तर के लिए अंक काटें',
  penalty: 'काटे जाने वाले अंक',
  durationInvalid: '1 से 180 तक पूरे मिनट दर्ज करें।',
  pointsInvalid:
    '100 तक सकारात्मक अंक, अधिकतम दो दशमलव स्थान और दिए जाने वाले अंकों से बड़ी कटौती नहीं रखें।',
  start: 'अभ्यास शुरू करें',
  question: 'प्रश्न {number} / {total}',
  timer: '{time} शेष',
  clear: 'उत्तर हटाएँ',
  previous: 'पिछला',
  next: 'अगला',
  finish: 'पूरा करें और स्कोर देखें',
  practiceResult: 'अभ्यास का परिणाम (आपकी उत्तर कुंजी से)',
  score: '{points} / {total} अंक · {correct} सही · {wrong} गलत · {skipped} छोड़े',
  answerResult: '{number}. {question} — आपका उत्तर: {answer}; कुंजी: {key}।',
  skippedAnswer: 'छोड़ा',
  editAgain: 'बदलें या फिर अभ्यास करें',
  validateError: 'इन प्रश्नों की जाँच नहीं कर सके।',
  jsonSize: 'अधिकतम 65,536 वर्ण इस्तेमाल करें।',
  jsonFormat: 'उदाहरण के फ़ॉर्मेट में वैध JSON चिपकाएँ।',
  questionCount: '1 से 50 प्रश्नों की एक सूची दें।',
  questionError: 'प्रश्न {number}: {reason}',
  objectExpected: 'एक ऑब्जेक्ट चाहिए।',
  fieldsExpected:
    'केवल question, options और answerIndex इस्तेमाल करें; प्रश्न की सीमा 2,000 वर्ण है।',
  choicesExpected: 'चार विकल्प दें, प्रत्येक अधिकतम 500 वर्ण का।',
  distinctExpected: 'सभी विकल्प अलग होने चाहिए।',
  indexExpected: 'answerIndex 0, 1, 2 या 3 (A, B, C या D) होना चाहिए।',
  duplicate: 'प्रश्न दोबारा है।',
  back: 'PYQ Lab पर वापस जाएँ',
  strategy: 'प्रश्न हल करने की रणनीति',
  strategyIntro:
    'यह मान्यताओं पर आधारित गणना है, UPSC के अंक, सटीकता या रैंक की भविष्यवाणी नहीं। दोनों परिदृश्यों के लिए अपनी मान्यताएँ दर्ज करें। कुछ सहेजा नहीं जाता, न वास्तविक प्रयास या XP में गिना जाता है।',
  comparisonType: 'तुलना का प्रकार',
  explicit: 'स्पष्ट प्रश्न संख्या',
  expected: 'अपेक्षित अंक',
  rule: 'काल्पनिक अंक नियम',
  correctPoints: 'सही उत्तर के अंक',
  wrongDeduction: 'गलत उत्तर की कटौती',
  pointHelp:
    'दशमलव (अधिकतम तीन दशमलव स्थान) या भिन्न जैसे 2/3 दर्ज करें। कटौती घटाने के लिए गैर-ऋणात्मक मान है; छोड़े प्रश्न पर शून्य अंक।',
  scenario: 'परिदृश्य {id}',
  scenarioCorrect: '{name} सही',
  scenarioWrong: '{name} गलत',
  scenarioSkipped: '{name} छोड़े',
  scenarioAttempted: '{name} हल किए',
  scenarioAccuracy: '{name} सटीकता की मान्यता (%)',
  scenarioAccuracyLabel: '{name} सटीकता की मान्यता',
  scenarioTotal: '{name} कुल',
  totalsHelp: 'दोनों में प्रश्नों की कुल संख्या समान (1 से 1000) हो।',
  accuracyHelp:
    'सटीकता आपकी अपनी मानी हुई प्रतिशत है, इतिहास से अनुमानित नहीं। अपेक्षित अंक इन मान्यताओं का औसत है, परिणाम या पास होने की संभावना का अनुमान नहीं।',
  paperTotal: 'प्रश्नपत्र में कुल प्रश्न',
  expectedHelp:
    'साझा कुल 1 से 1000; सटीकता 0 से 100%, अधिकतम तीन दशमलव स्थान। बिना हल किए सभी प्रश्न छोड़े माने जाएँगे।',
  compare: 'परिदृश्यों की तुलना करें',
  exact: 'काल्पनिक अंक, सटीक गणना',
  expectedPoints: 'आपकी मान्यताओं के तहत अपेक्षित अंक',
  scenarioPoints: 'परिदृश्य {id}: {points} अंक ({attempted}/{total} हल किए)',
  difference: 'B में से A घटाएँ: {difference} अंक',
  exactRule:
    'अंक = सही प्रश्नों की संख्या × सही के अंक − गलत प्रश्नों की संख्या × गलत की कटौती। यह अंतर केवल आपकी दी हुई काल्पनिक संख्या से है।',
  expectedRule:
    'अपेक्षित अंक = हल किए प्रश्न × (मानी हुई सटीकता की संभावना × सही के अंक − (1 − मानी हुई सटीकता की संभावना) × गलत की कटौती)।',
  exactFractions: 'भिन्न सटीक हैं, गोल नहीं किए गए।',
  assumptionsError: 'परिदृश्य की मान्यताएँ जाँचें।',
  pointFormat: '{label} के लिए गैर-ऋणात्मक दशमलव (अधिकतम 3 स्थान) या भिन्न दें।',
  pointRangeZero: '{label} 0 से 1000 तक हों, भिन्न का हर शून्य न हो।',
  pointRange: '{label} 0 से अधिक और 1000 तक हों, भिन्न का हर शून्य न हो।',
  countRange: '{label} 0 से 1000 तक पूरी संख्या हो।',
  totalRange: '{label} 1 से 1000 तक हो।',
  equalTotals: 'दोनों परिदृश्यों में प्रश्नों की कुल संख्या समान होनी चाहिए।',
  attemptedBeyond: '{label} प्रश्नपत्र के कुल से अधिक नहीं हो सकता।',
  accuracyFormat: '{label} 0 से 100 तक प्रतिशत हो, अधिकतम तीन दशमलव स्थान।',
  accuracyRange: '{label} 0 से 100 प्रतिशत हो।'
}
export const PYQ_EXAM_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function usePyqExamText(): Translate {
  const { locale } = useLocale()
  return (key, vars) => screenText(PYQ_EXAM_MESSAGES, locale, key, vars)
}

// Translate only known app-authored validation messages; neither parser nor score math changes.
export function privateMockError(message: string, text: Translate): string {
  for (const key of ['validateError', 'jsonSize', 'jsonFormat', 'questionCount'] as const) {
    if (message === en[key]) return text(key)
  }
  const item = /^Question (\d+): (.+)$/.exec(message)
  if (item) {
    for (const key of [
      'objectExpected',
      'fieldsExpected',
      'choicesExpected',
      'distinctExpected',
      'indexExpected',
      'duplicate'
    ] as const) {
      if (item[2] === en[key]) return text('questionError', { number: item[1], reason: text(key) })
    }
  }
  return message
}

export function strategyError(message: string, text: Translate): string {
  if (message === en.assumptionsError) return text('assumptionsError')
  if (message === en.equalTotals) return text('equalTotals')
  const labels: [string, string][] = [
    [en.correctPoints, text('correctPoints')],
    [en.wrongDeduction, text('wrongDeduction')],
    [en.paperTotal, text('paperTotal')]
  ]
  for (const id of ['A', 'B']) {
    const name = text('scenario', { id })
    for (const key of [
      'scenarioCorrect',
      'scenarioWrong',
      'scenarioSkipped',
      'scenarioAttempted',
      'scenarioAccuracyLabel',
      'scenarioTotal'
    ] as const) {
      labels.push([en[key].replace('{name}', 'Scenario ' + id), text(key, { name })])
    }
  }
  for (const [label, translated] of labels) {
    for (const key of [
      'pointFormat',
      'pointRangeZero',
      'pointRange',
      'countRange',
      'totalRange',
      'attemptedBeyond',
      'accuracyFormat',
      'accuracyRange'
    ] as const) {
      if (message === en[key].replace('{label}', label)) return text(key, { label: translated })
    }
  }
  return message
}
