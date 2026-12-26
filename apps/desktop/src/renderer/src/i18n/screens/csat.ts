import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  ariaSection: 'Original CSAT practice',
  backToPyqLab: 'Back to PYQ Lab',
  heading: 'CSAT numeracy, reasoning, DI and reading',
  disclaimer:
    'Original exercises, not official UPSC questions or marks. This set is kept in memory for up to 45 minutes and is lost when the app restarts.',
  loading: 'Loading local practice…',
  genericError: 'Could not update this local practice set. Try again.',
  expiredError: 'This practice set is no longer available. Start a fresh set.',
  topicLabel: 'Practice topic',
  topicMixed: 'Mixed numeracy',
  topicPercentages: 'Percentages',
  topicRatios: 'Ratios',
  topicWork: 'Time and work',
  topicAverages: 'Averages',
  topicOrdering: 'Logical ordering',
  topicSyllogisms: 'Syllogisms (logical reasoning)',
  topicNumberSeries: 'Number series (logical reasoning)',
  topicDi: 'Data interpretation (tables)',
  history: 'Session practice history',
  historyCounts: '{correct}/{answered} correct ({answered} of {total} answered)',
  completed: 'Completed',
  inProgress: 'In progress',
  byTopic: 'By topic: {summary}',
  topicReading: 'Reading comprehension (fictional passages)',
  readingNote: 'Ten authored fictional passages; later sets may repeat passages.',
  questionsLabel: 'Questions',
  questionsFive: '5 questions',
  questionsTen: '10 questions',
  timeLimitLabel: 'Practice time limit',
  untimed: 'Untimed',
  secondsPerQuestion: '{seconds} seconds per question',
  setupNote:
    'An unfinished set with the same choices resumes. Timing is one local countdown for the whole set, including resumed questions, not an exam score or server-enforced deadline. Leaving this screen discards the timer, but not recorded choices.',
  startButton: 'Start CSAT practice',
  resumeNotice: 'A previous local practice set is available. Its timer is not retained.',
  continueUntimed: 'Continue untimed',
  backToSetup: 'Back to CSAT setup',
  progressLine: 'Question {position} of {size} · {topic} · {answered} answered',
  timeUp: 'Time is up. Review recorded answers or return to setup for untimed practice.',
  timerAria: 'Practice time remaining',
  checkAnswer: 'Check my answer',
  showWorkedAnswer: 'Show my worked answer',
  correct: 'Correct.',
  notQuite: 'Not quite.',
  recordedChoice: 'Your recorded choice: {choice}.',
  workedStepsAria: 'Worked steps',
  allAnswered: 'All questions answered.',
  previousQuestion: 'Previous question',
  nextQuestion: 'Next question'
} as const

export type CsatMessageKey = keyof typeof en

const hi: Record<CsatMessageKey, string> = {
  ariaSection: 'मूल CSAT अभ्यास',
  backToPyqLab: 'PYQ Lab पर वापस जाएँ',
  heading: 'CSAT गणित, तर्कशक्ति, आँकड़ों की व्याख्या और पठन',
  disclaimer:
    'ये मौलिक अभ्यास हैं, आधिकारिक UPSC प्रश्न या अंक नहीं। यह सेट 45 मिनट तक मेमोरी में रहता है और ऐप रीस्टार्ट होने पर हट जाता है।',
  loading: 'स्थानीय अभ्यास लोड हो रहा है…',
  genericError: 'यह स्थानीय अभ्यास सेट अपडेट नहीं हो सका। फिर से प्रयास करें।',
  expiredError: 'यह अभ्यास सेट अब उपलब्ध नहीं है। नया सेट शुरू करें।',
  topicLabel: 'अभ्यास विषय',
  topicMixed: 'मिश्रित गणित',
  topicPercentages: 'प्रतिशत',
  topicRatios: 'अनुपात',
  topicWork: 'समय और कार्य',
  topicAverages: 'औसत',
  topicOrdering: 'तार्किक क्रम',
  topicSyllogisms: 'न्यायवाक्य (तार्किक तर्कशक्ति)',
  topicNumberSeries: 'संख्या श्रृंखला (तार्किक तर्कशक्ति)',
  topicDi: 'आँकड़ों की व्याख्या (तालिकाएँ)',
  history: 'सत्र के अभ्यास का इतिहास',
  historyCounts: '{correct}/{answered} सही ({total} में से {answered} उत्तर दिए)',
  completed: 'पूरा हुआ',
  inProgress: 'जारी है',
  byTopic: 'विषयवार: {summary}',
  topicReading: 'पठन बोध (काल्पनिक गद्यांश)',
  readingNote: 'दस मौलिक काल्पनिक गद्यांश; आगे के सेटों में गद्यांश दोहराए जा सकते हैं।',
  questionsLabel: 'प्रश्न संख्या',
  questionsFive: '5 प्रश्न',
  questionsTen: '10 प्रश्न',
  timeLimitLabel: 'अभ्यास समय सीमा',
  untimed: 'बिना समय सीमा',
  secondsPerQuestion: 'प्रति प्रश्न {seconds} सेकंड',
  setupNote:
    'समान विकल्पों वाला अधूरा सेट फिर से शुरू हो जाता है। समय सीमा पूरे सेट के लिए एक स्थानीय काउंटडाउन है, परीक्षा स्कोर या सर्वर सीमा नहीं। इस स्क्रीन से बाहर जाने पर टाइमर हट जाता है, पर दर्ज विकल्प सुरक्षित रहते हैं।',
  startButton: 'CSAT अभ्यास शुरू करें',
  resumeNotice: 'पिछला स्थानीय अभ्यास सेट उपलब्ध है। उसका टाइमर सुरक्षित नहीं रहता।',
  continueUntimed: 'बिना टाइमर जारी रखें',
  backToSetup: 'CSAT सेटअप पर वापस जाएँ',
  progressLine: 'प्रश्न {position} / {size} · {topic} · {answered} उत्तर दिए गए',
  timeUp: 'समय समाप्त हो गया। दर्ज उत्तर देखें या बिना टाइमर अभ्यास के लिए सेटअप पर लौटें।',
  timerAria: 'शेष अभ्यास समय',
  checkAnswer: 'मेरा उत्तर जाँचें',
  showWorkedAnswer: 'हल सहित उत्तर दिखाएँ',
  correct: 'सही।',
  notQuite: 'सही नहीं।',
  recordedChoice: 'आपका दर्ज विकल्प: {choice}.',
  workedStepsAria: 'हल के चरण',
  allAnswered: 'सभी प्रश्नों के उत्तर दे दिए गए हैं।',
  previousQuestion: 'पिछला प्रश्न',
  nextQuestion: 'अगला प्रश्न'
}

export const CSAT_MESSAGES: ScreenCatalogue<CsatMessageKey> = { en, hi }

export function useCsatText(): (
  key: CsatMessageKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CSAT_MESSAGES, locale, key, vars)
}
